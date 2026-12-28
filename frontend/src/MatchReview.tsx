import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import {
  api,
  BANK_DATA,
  type Match,
  type MatchSide,
  type SameAccount,
  type ToCheck,
  type Unpaired,
} from "./api";
import { money, shortDate, signedMoney } from "./format";
import { say } from "./Toasts";

export function useToCheck() {
  return useQuery({ queryKey: [BANK_DATA, "matches"], queryFn: api.toCheck });
}

/** Changes totals everywhere, so everything worked out from transactions loads again. */
export function useAnswer(onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, same }: { id: string; same: boolean }) => api.answerMatch(id, same),
    onSuccess: async (_, { same }) => {
      await queryClient.invalidateQueries({ queryKey: [BANK_DATA] });
      say(same ? "Matched. It counts once now." : "Kept apart. Both count by themselves.");
      onDone?.();
    },
  });
}

/** On pages with totals, says that an answer could still change them. */
export function ToCheckNotice() {
  const { data } = useToCheck();
  const count = (data?.matches.length ?? 0) + (data?.unpaired.length ?? 0);
  if (data && data.same_accounts.length > 0) {
    return (
      <p className="notice">
        One account seems to be here twice, so these totals can be too high.{" "}
        <Link to="/accounts">Check it</Link>
      </p>
    );
  }
  if (count === 0) return null;
  return (
    <p className="notice">
      {count === 1
        ? "1 possible transfer or duplicate needs your answer, so these totals can still change."
        : `${count} possible transfers or duplicates need your answer, so these totals can still change.`}{" "}
      <Link to="/accounts">{count === 1 ? "Check it" : "Check them"}</Link>
    </p>
  );
}

export function MatchReview() {
  const { data, error } = useToCheck();
  if (error && !data) {
    return (
      <p className="card error" role="alert">
        {error.message}
      </p>
    );
  }
  if (!data) return null;
  return (
    <>
      <SameAccounts pairs={data.same_accounts} />
      <Questions {...data} />
    </>
  );
}

function SameAccounts({ pairs }: { pairs: SameAccount[] }) {
  if (pairs.length === 0) return null;
  return (
    <section className="card" aria-labelledby="same-heading">
      <h2 id="same-heading">Is this one account, added twice?</h2>
      <ul className="rows">
        {pairs.map(({ first_name, second_name }, index) => (
          <li key={index}>
            {first_name === second_name
              ? `Two accounts called ${first_name}`
              : `${first_name} and ${second_name}`}{" "}
            have most of the same transactions. If they are the same account, everything in it
            counts twice until you remove one of them.
          </li>
        ))}
      </ul>
    </section>
  );
}

function Questions({ matches, unpaired }: ToCheck) {
  if (matches.length + unpaired.length === 0) return null;
  return (
    <section className="card" aria-labelledby="review-heading">
      <h2 id="review-heading">Is this the same money?</h2>
      <p className="hint">
        These look alike in two accounts, but not enough to be sure. Until you answer, both count.
      </p>
      <ul className="rows matches">
        {matches.map((match) => (
          <Question key={match.id} match={match} />
        ))}
        {unpaired.map((group) => (
          <UnpairedQuestion key={group.ids[0]} group={group} />
        ))}
      </ul>
    </section>
  );
}

function Question({ match: { id, kind, first, second } }: { match: Match }) {
  const answer = useAnswer();
  const transfer = kind === "transfer";
  return (
    <li>
      <p className="row-title">
        {transfer
          ? `Did you move this from ${first.account_name} to ${second.account_name}?`
          : "Is this one purchase, listed twice?"}
      </p>
      <Side side={first} />
      <Side side={second} />
      <div className="form-actions">
        <button
          className="button button-secondary"
          disabled={answer.isPending}
          onClick={() => answer.mutate({ id, same: true })}
        >
          {transfer ? "Yes, don't count it" : "Yes, count it once"}
        </button>
        <button
          className="button button-secondary"
          disabled={answer.isPending}
          onClick={() => answer.mutate({ id, same: false })}
        >
          No, count both
        </button>
      </div>
      {answer.error && (
        <p className="error" role="alert">
          {answer.error.message}
        </p>
      )}
    </li>
  );
}

function Side({ side }: { side: MatchSide }) {
  return (
    <p className="match-side">
      <span>
        {side.name}
        <span className="hint">
          {side.account_name}, {shortDate(side.date)}
        </span>
      </span>
      <span className="amount">{signedMoney(side.amount, side.currency)}</span>
    </p>
  );
}

function UnpairedQuestion({ group }: { group: Unpaired }) {
  const queryClient = useQueryClient();
  const answer = useMutation({
    mutationFn: (transfer: boolean) => api.answerUnpaired(group.ids, transfer),
    onSuccess: async (_, transfer) => {
      await queryClient.invalidateQueries({ queryKey: [BANK_DATA] });
      say(transfer ? "Marked as your own money." : "Counted as income.");
    },
  });
  const total = money(Number(group.total), group.currency);
  const one = group.ids.length === 1;
  return (
    <li>
      <p className="row-title">
        Is the {total} from {group.other_name} your own money?
      </p>
      <p>
        {one ? "One payment" : `${group.ids.length} payments`} from {group.merchant} arrived in{" "}
        {group.account_name}{" "}
        {one
          ? `on ${shortDate(group.first_date)}`
          : `between ${shortDate(group.first_date)} and ${shortDate(group.last_date)}`}
        , with no matching line in {group.other_name}. A file from {group.other_name} that covers{" "}
        {one ? "that day" : "those days"} would settle it too.
      </p>
      <div className="form-actions">
        <button
          className="button button-secondary"
          disabled={answer.isPending}
          onClick={() => answer.mutate(true)}
        >
          Yes, don't count it
        </button>
        <button
          className="button button-secondary"
          disabled={answer.isPending}
          onClick={() => answer.mutate(false)}
        >
          No, it's income
        </button>
      </div>
      {answer.error && (
        <p className="error" role="alert">
          {answer.error.message}
        </p>
      )}
    </li>
  );
}
