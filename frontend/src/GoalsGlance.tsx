import { Link } from "react-router";

import { money } from "./format";
import { percentSaved } from "./goals";
import { GoalBar, useGoals } from "./GoalsPage";

const SHOWN = 3;

/** How the saving goals are going, in a few lines. */
export function GoalsGlance() {
  const query = useGoals();
  const goals = query.data?.goals ?? [];
  const reached = goals.filter((goal) => goal.reached).length;

  return (
    <section aria-labelledby="glance-heading">
      <div className="card-head">
        <h2 id="glance-heading">Saving goals</h2>
        {goals.length > 0 && <Link to="/goals">See goals</Link>}
      </div>
      {query.isPending && <p className="hint">Loading your goals…</p>}
      {query.error && !query.data && (
        <p className="error" role="alert">
          {query.error.message}
        </p>
      )}
      {query.data && goals.length === 0 && (
        <p className="hint">
          None yet. <Link to="/goals">Add a goal</Link> to see here how far along it is.
        </p>
      )}
      {goals.length > 0 && (
        <p className="hint">
          {reached === goals.length
            ? goals.length === 1
              ? "You reached your goal."
              : `You reached all ${goals.length} goals.`
            : `${reached} of ${goals.length} reached.`}
        </p>
      )}
      <ul className="rows">
        {goals.slice(0, SHOWN).map((goal) => (
          <li key={goal.id} className="measure">
            <span className="row-title">{goal.name}</span>
            <span className="amount">{goal.reached ? "Reached" : `${percentSaved(goal)}%`}</span>
            <GoalBar goal={goal} />
            <span className="hint">
              {money(Number(goal.saved), goal.currency)} of{" "}
              {money(Number(goal.target), goal.currency)}
            </span>
          </li>
        ))}
      </ul>
      {goals.length > SHOWN && (
        <p className="hint">
          And {goals.length - SHOWN} more {goals.length - SHOWN === 1 ? "goal" : "goals"}.
        </p>
      )}
    </section>
  );
}
