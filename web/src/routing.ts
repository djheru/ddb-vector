/**
 * The router publishes a new address as an ordinary React update, not in a
 * transition.
 *
 * In a transition, the address that React shows is a moment behind the real
 * address. A second click in that moment builds on the old address, and state
 * that a page reads from the address can disagree with it after the back
 * button. A transition only helps a route that suspends, and no route does.
 *
 * `main.tsx` and the test render helper both use this value, so the unit tests
 * run with the router behavior of the application.
 */
export const ROUTER_USES_TRANSITIONS = false;
