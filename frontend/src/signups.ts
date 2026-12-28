/** Whether people can make an account here. A public copy only offers the demo. */
export const signupsOpen = () => import.meta.env.VITE_SIGNUPS_OPEN !== "false";
