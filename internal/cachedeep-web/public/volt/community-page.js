/** Legacy /community/ entry — send readers into the console board. */
(function () {
  var hash = String(location.hash || "");
  var thread = /^#t-(\d+)$/.exec(hash);
  location.replace(thread ? "/console/#community/t/" + thread[1] : "/console/#community");
})();
