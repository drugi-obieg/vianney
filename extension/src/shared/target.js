// Browser this build is for and what it offers there. The extension files are the same for every browser except this one:
// tools/build.mjs writes a different TARGET line into the Firefox and Safari builds (the committed copy is for Chrome,
// Edge and Brave).
//   kev: the local model Kev-0.6B can be downloaded and run. Off in Safari: it has not been tested on iOS, where a process
//        that grows by a few hundred MB may be terminated by the system.
export const TARGET = Object.freeze({ name: 'chrome', kev: true });
