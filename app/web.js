/* Web-app mode marker: no extension runtime here, so the notices adapt. */
(function () {
  var inExtension = !!(window.chrome && window.chrome.runtime && window.chrome.runtime.id);
  if (inExtension) return;
  document.documentElement.classList.add("is-web");
  if (document.body) document.body.classList.add("is-web");
  else document.addEventListener("DOMContentLoaded", function () { document.body.classList.add("is-web"); });
})();
