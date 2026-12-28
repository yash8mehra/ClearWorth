"""Visits are counted per page and day, without saying who came."""

from fastapi.testclient import TestClient

from app.main import app
from app.queue import get_redis
from app.visits import report, visits


def test_counts_each_page_and_says_nothing_about_the_visitor():
    client = TestClient(app)
    assert report() == "No visits in the last 30 days."
    for page in ("/", "/login", "/login"):
        response = client.post("/api/visits", json={"page": page})
        assert response.status_code == 204
        assert "set-cookie" not in response.headers
    [counts] = visits().values()
    assert counts == {"/": 1, "/login": 2}
    assert "3 visits" in report()
    [key] = get_redis().keys("visits:*")
    assert get_redis().ttl(key) > 0


def test_only_counts_pages_that_exist():
    client = TestClient(app)
    assert client.post("/api/visits", json={"page": "/buy-now"}).status_code == 422
    assert visits() == {}


def test_one_visitor_cannot_run_up_the_count():
    client = TestClient(app)
    for _ in range(205):
        assert client.post("/api/visits", json={"page": "/"}).status_code == 204
    [counts] = visits().values()
    assert counts == {"/": 200}
