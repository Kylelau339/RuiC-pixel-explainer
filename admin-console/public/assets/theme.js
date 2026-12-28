document.documentElement.dataset.theme = localStorage.getItem("cd-ops-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
