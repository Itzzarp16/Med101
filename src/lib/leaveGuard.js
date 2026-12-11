// Lets a screen ask to be asked "Do you want to leave?" before the phone's back gesture
// takes it away. The quiz sets a guard while an attempt is in progress; App's popstate
// handler checks it. The guard is a function that opens the confirmation pop-up.
let guard = null;
export function setLeaveGuard(fn) { guard = fn || null; }
export function getLeaveGuard() { return guard; }
