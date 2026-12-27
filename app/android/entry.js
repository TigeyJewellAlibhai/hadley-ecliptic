// The app on Android: the same pages, after the bridge.
import "./bridge.js";
import "../src/app.js";
// Until the layout for this screen is chosen, nothing is shown.
document.documentElement.classList.remove("wait");
