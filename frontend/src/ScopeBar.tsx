import { Link } from "react-router";

import { counts, inScope, list, useScope } from "./scope";

const NAMES_SHOWN = 4;

/** Picks all accounts, the personal or business ones, or just one. */
export function ScopeSelect() {
  const { accounts, picked, pick } = useScope();
  // An old link can be about a loan. Then the picker says so, and offers a way back.
  const pickable = accounts.filter((account) => counts(account) || account.id === picked);
  if (pickable.length < 2 && !picked) return null;
  const places = [...new Set(pickable.map(({ place }) => place))];
  return (
    <select
      className="scope-select"
      aria-label="Account"
      value={picked}
      onChange={(event) => pick(event.target.value)}
    >
      <option value="">All accounts</option>
      {pickable.some(({ purpose }) => purpose === "business") && (
        <>
          <option value="personal">Personal accounts</option>
          <option value="business">Business accounts</option>
        </>
      )}
      {places.map((place) => (
        <optgroup key={place} label={place}>
          {pickable
            .filter((account) => account.place === place)
            .map(({ id, name, mask }) => (
              <option key={id} value={id}>
                {name} {mask}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Says in words which accounts the numbers on the page come from. */
export function Included() {
  const { accounts, scope } = useScope();
  const mine = accounts.filter((account) => inScope(account, scope));
  const counted = mine.filter(counts).map(({ name }) => name);
  const others = mine.filter((account) => !counts(account)).map(({ name }) => name);
  if (mine.length === 0) return null;
  return (
    <p className="hint included">
      {counted.length === 0
        ? null
        : counted.length > NAMES_SHOWN
        ? `Counts ${counted.length} accounts: ${counted.slice(0, NAMES_SHOWN - 1).join(", ")} and ${counted.length - NAMES_SHOWN + 1} more.`
        : `Counts ${list(counted)}.`}
      {others.length > 0 && ` ${list(others)} ${others.length > 1 ? "aren't" : "isn't"} a bank account or card, so not counted.`}{" "}
      <Link to="/accounts">See accounts</Link>
    </p>
  );
}

export function ScopeBar() {
  return (
    <div className="scope-bar">
      <ScopeSelect />
      <Included />
    </div>
  );
}
