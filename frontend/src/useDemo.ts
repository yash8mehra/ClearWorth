import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "./api";

/** Opens a new demo account and logs the visitor in to it. */
export function useDemo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.tryDemo,
    onSuccess: (user) => {
      queryClient.setQueryData(["me"], user);
      // The visitor can have scrolled down before pressing the button.
      window.scrollTo(0, 0);
    },
  });
}
