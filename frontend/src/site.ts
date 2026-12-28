/** Facts about the public website. The build uses them too, for link previews and the sitemap. */

export const REPOSITORY = "https://github.com/yash8mehra/ClearWorth";

/** Shown in the footer and on the legal pages once it is filled in. */
export const CONTACT_EMAIL: string | null = null;

export type PublicPage = { path: string; title: string; description: string };

export const HOME: PublicPage = {
  path: "/",
  title: "ClearWorth: see how deep your money runs",
  description:
    "See every account as one water level that rises with each paycheck and falls with each bill, with the next 30 days predicted. Try it with a demo account, no sign-up needed.",
};

export const PUBLIC_PAGES = {
  login: {
    path: "/login",
    title: "Log in | ClearWorth",
    description:
      "Log in to ClearWorth, or open a demo account with two years of made-up transactions and no sign-up.",
  },
  signup: {
    path: "/signup",
    title: "Create an account | ClearWorth",
    description:
      "Create a free ClearWorth account to see your balance, bills, budgets and saving goals in one place.",
  },
  privacy: {
    path: "/privacy",
    title: "Privacy policy | ClearWorth",
    description:
      "What ClearWorth stores, why, and how to delete it. One cookie, no ads and no tracking.",
  },
  terms: {
    path: "/terms",
    title: "Terms and conditions | ClearWorth",
    description: "The rules for using ClearWorth, and what it can and can't promise.",
  },
} satisfies Record<string, PublicPage>;

export const NOT_FOUND_TITLE = "Page not found | ClearWorth";

/** Pages that need a login. */
export const APP_PATHS = ["/spending", "/forecast", "/what-if", "/goals", "/transactions"];
