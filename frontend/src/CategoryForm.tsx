import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";

import { api, BANK_DATA, type Transaction } from "./api";
import { category } from "./format";
import { say } from "./Toasts";

/** Moves a transaction, or everything from its merchant, to another category. */
export function CategoryForm({ item, onDone }: { item: Transaction; onDone: () => void }) {
  const queryClient = useQueryClient();
  const options = useQuery({
    queryKey: ["categories"],
    queryFn: api.categories,
    staleTime: Infinity,
  });
  const save = useMutation({
    mutationFn: ({ name, whole }: { name: string; whole: boolean }) =>
      api.setCategory(item.id, name || null, whole),
    onSuccess: async ({ changed }) => {
      await queryClient.invalidateQueries({ queryKey: [BANK_DATA] });
      say(changed === 1 ? "Changed 1 transaction." : `Changed ${changed} transactions.`);
      onDone();
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({ name: String(form.get("category")), whole: form.get("whole") === "on" });
  }

  if (!options.data) {
    return (
      <p className={options.error ? "hint error" : "hint"} role="status">
        {options.error?.message ?? "Loading categories…"}
      </p>
    );
  }
  const names = options.data.categories;
  return (
    <form className="category-form" onSubmit={onSubmit}>
      {item.description && <p className="hint">The bank's words: {item.description}</p>}
      <label>
        Category for {item.name}
        <select
          name="category"
          defaultValue={item.category && names.includes(item.category) ? item.category : ""}
          autoFocus
        >
          <option value="">{item.bank_category ? "The bank's" : "None picked"}: {category(item.bank_category)}</option>
          {names.map((name) => (
            <option key={name} value={name}>
              {category(name)}
              {name === "TRANSFER" && " (not counted)"}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" name="whole" defaultChecked />
        Everything from {item.name}, now and later, except ones you changed on their own
      </label>
      <div className="form-actions">
        <button className="button" disabled={save.isPending}>
          Save
        </button>
        <button type="button" className="link-button" onClick={onDone}>
          Cancel
        </button>
      </div>
      {save.error && (
        <p className="error" role="alert">
          {save.error.message}
        </p>
      )}
    </form>
  );
}
