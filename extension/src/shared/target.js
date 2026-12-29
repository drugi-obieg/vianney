// Browser this build is for and what it offers there. The extension files are the same for every browser except this one:
// tools/build.mjs writes a different TARGET line into the Firefox and Safari builds (the committed copy is for Chrome,
// Edge and Brave).
//   kev: the local model Kev-0.6B can be downloaded and run. Off in Safari: it has not been tested on iOS, where a process
//        that grows by a few hundred MB may be terminated by the system.
//   sites: the rules can also be applied to other websites. Off in Safari, where the way the scripts are registered
//        has not been tested.
//   history: extensions can read the browsing history, for the report of src/history/. Safari has no such API.
export const TARGET = Object.freeze({ name: 'chrome', kev: true, sites: true, history: true });
