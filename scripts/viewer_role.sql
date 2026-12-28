-- The login for the database viewer in docker-compose.yml. It can read every user's rows and
-- change none of them, even if someone turns the read-only setting off. Safe to run again.
\set ON_ERROR_STOP on
\getenv password PGPASSWORD
SELECT 'CREATE ROLE viewer' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'viewer') \gexec
ALTER ROLE viewer LOGIN BYPASSRLS PASSWORD :'password';
ALTER ROLE viewer SET default_transaction_read_only = on;
GRANT pg_read_all_data TO viewer;
