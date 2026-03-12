const root = document.querySelector("#app");

if (!root) {
  throw new Error("Root element not found");
}

root.innerHTML = `
  <main class="shell">
    <span class="eyebrow">AI Workflow Ops</span>
    <h1>AI Ops Inbox</h1>
    <p>
      Repository scaffold is in place. The next commits wire the inbox, review queue,
      integrations, and metrics experience.
    </p>
  </main>
`;
