(() => {
  const $ = (id) => document.getElementById(id);
  const wide = window.matchMedia("(min-width: 900px)");
  let profile = null;
  let view = new URLSearchParams(location.search).get("view") === "data" ? "data" : "software";
  let mode = "ask";
  let busy = false;
  let history = [];
  let session = 0; // changes on "New chat" so late replies are dropped

  // Build elements with textContent so nothing from data or AI is run as HTML.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    node.append(...children.filter(Boolean));
    return node;
  }
  const external = (href, text, cls) => el("a", { href, text, class: cls || "", target: "_blank", rel: "noopener noreferrer" });

  /* ---------- portfolio ---------- */
  function askButton(question) {
    return el("button", { type: "button", class: "ask", text: "Ask the agent about this",
      onclick: () => { openChat(); setMode("ask"); sendQuestion(question); } });
  }

  function renderStatic() {
    const b = profile.basics;
    $("headline").textContent = b.headline;
    $("current").textContent = `${b.current}, ${b.location}`;
    $("links").replaceChildren(
      el("a", { href: `mailto:${b.email}`, class: "button", text: "Email" }),
      ...Object.entries(b.links).map(([name, url]) => external(url, name, "button")));
    $("highlights").replaceChildren(...b.highlights.map((t) => {
      const [first, ...rest] = t.split(" "); // the leading number is shown large
      return el("li", {}, el("b", { text: first }), el("span", { text: " " + rest.join(" ") }));
    }));
    $("roles").replaceChildren(...b.open_to.map((t) => el("li", { text: t })));
    const e = profile.education;
    $("education").replaceChildren(el("div", { class: "entry" },
      el("h3", { text: e.school }), el("p", { text: e.degree }), el("p", { class: "meta", text: `${e.period}, ${e.score}` })));
    $("achievements").replaceChildren(
      ...profile.achievements.map((t) => el("li", { text: t })),
      ...profile.certifications.map((c) => el("li", {}, external(c.url, c.name))));
    $("views").replaceChildren(...Object.entries(profile.views).map(([key, v]) =>
      el("button", { type: "button", "data-view": key, text: v.label, onclick: () => setView(key) })));
    $("suggestions").replaceChildren(...profile.suggestions.map((s) =>
      el("button", { type: "button", text: s.question, onclick: () => instantAnswer(s) })));
  }

  function renderView() {
    const v = profile.views[view];
    $("summary").textContent = v.summary;
    $("resume").href = v.resume;
    $("resume").textContent = view === "data" ? "Download data resume" : "Download software resume";
    for (const b of $("views").children) b.setAttribute("aria-pressed", String(b.dataset.view === view));

    $("experience").replaceChildren(...profile.experience.map((j) => el("article", { class: "entry" },
      el("h3", { text: `${j.title}, ${j.company}` }),
      el("p", { class: "meta", text: `${j.period}, ${j.location}` }),
      el("ul", {}, ...j.points[view].map((p) => el("li", { text: p }))),
      el("div", { class: "entry-actions" }, askButton(`Tell me about his work at ${j.company}.`)))));

    const ordered = [...profile.projects].sort((a, b) => (b.view === view) - (a.view === view));
    $("projects").replaceChildren(...ordered.map((p) => el("article", { class: "entry" },
      el("h3", { text: p.name }),
      el("p", { class: "meta", text: p.stack.join(", ") }),
      el("ul", {}, ...p.points.map((t) => el("li", { text: t }))),
      el("div", { class: "entry-actions" }, askButton(`Tell me about "${p.name}".`),
        ...Object.entries(p.links).map(([name, url]) => external(url, name))))));

    $("skills").replaceChildren(...Object.entries(profile.skills[view]).map(([group, items]) =>
      el("div", { class: "skill-group" }, el("dt", { text: group }),
        el("dd", {}, ...items.map((item) => el("span", { text: item }))))));
  }

  function setView(next) {
    view = next;
    const url = new URL(location.href);
    url.searchParams.set("view", next);
    window.history.replaceState(window.history.state, "", url);
    renderView();
  }

  /* ---------- safe mini markdown: bold, links, bullets ---------- */
  function inline(text) {
    const out = [];
    const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)|(https?:\/\/[^\s)<>]*[^\s)<>.,;:!?])/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      out.push(text.slice(last, m.index));
      if (m[1]) out.push(el("strong", {}, ...inline(m[1])));
      else if (m[2]) out.push(external(m[3], m[2]));
      else out.push(external(m[4], m[4]));
      last = re.lastIndex;
    }
    out.push(text.slice(last));
    return out;
  }

  function markdown(text) {
    const nodes = [];
    let list = null;
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      const bullet = line.match(/^(?:[-*•]|\d+\.)\s+(.*)/);
      if (bullet) {
        if (!list) nodes.push((list = el("ul")));
        list.append(el("li", {}, ...inline(bullet[1])));
      } else {
        list = null;
        if (line) nodes.push(el("p", {}, ...inline(line.replace(/^#+\s*/, ""))));
      }
    }
    return nodes;
  }

  /* ---------- chat ---------- */
  const stream = $("stream");
  const input = $("input");
  const scrollDown = () => { stream.scrollTop = stream.scrollHeight; };

  function addMessage(kind, ...children) {
    $("welcome").hidden = true;
    $("reset").hidden = false;
    const node = el("div", { class: `msg ${kind}` }, ...children);
    $("messages").append(node);
    scrollDown();
    return node;
  }
  const typing = (label) => el("div", {}, el("span", { class: "typing", "aria-label": label }, el("i"), el("i"), el("i")));

  function setBusy(value) {
    busy = value;
    $("send").disabled = value;
  }

  async function readError(res) {
    try {
      const data = await res.json();
      if (typeof data.detail === "string") return data.detail;
    } catch { /* not JSON */ }
    return "The agent could not answer just now. Please try again.";
  }

  function instantAnswer(s) {
    if (busy) return;
    addMessage("user", s.question);
    addMessage("bot", ...markdown(s.answer));
    history.push({ role: "user", content: s.question }, { role: "assistant", content: s.answer });
  }

  async function sendQuestion(question) {
    if (busy) return;
    if (question.length > 800) { addMessage("error", "Please keep questions under 800 characters. For a job description, use Check job fit."); return; }
    const mine = session;
    setBusy(true);
    addMessage("user", question);
    const bubble = addMessage("bot", typing("The agent is writing"));
    const turn = { role: "user", content: question };
    try {
      const messages = [...history, turn].slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 900) }));
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages }) });
      if (!res.ok) throw new Error(await readError(res));
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let answer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (mine !== session) { reader.cancel(); return; }
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        const nearBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 80;
        bubble.replaceChildren(...markdown(answer));
        if (nearBottom) scrollDown();
      }
      if (!answer.trim()) throw new Error("No answer came back. Please ask again.");
      history.push(turn, { role: "assistant", content: answer });
    } catch (err) {
      if (mine !== session) return;
      bubble.className = "msg error";
      bubble.textContent = err instanceof TypeError ? "Connection problem. Check your internet and try again." : err.message;
    } finally {
      if (mine === session) setBusy(false);
    }
  }

  function fitCard(r) {
    const email = profile.basics.email;
    const labels = { met: "Met", partial: "Partial", missing: "Missing" };
    const subject = encodeURIComponent(`Opportunity: ${r.role_title || "a role"}`);
    const plain = [`${r.role_title}: ${r.score}/100 (${r.fit_type})`, r.summary,
      ...r.requirements.map((q) => `[${labels[q.status]}] ${q.requirement}: ${q.evidence}`),
      `Portfolio: ${location.origin}`].join("\n");
    const copy = el("button", { type: "button", class: "button", text: "Copy result", onclick: async () => {
      try { await navigator.clipboard.writeText(plain); copy.textContent = "Copied"; }
      catch { copy.textContent = "Copy not available"; }
    } });
    const ring = el("div", { class: "ring", role: "img", "aria-label": `Fit score ${r.score} out of 100` }, el("b", { text: String(r.score) }));
    ring.style.setProperty("--p", r.score);
    return [
      el("div", { class: "fit-top" }, ring, el("div", {}, el("h4", { text: r.fit_type }), el("p", { text: r.role_title }))),
      el("p", { text: r.summary }),
      ...r.notes.map((n) => el("p", { class: "note", text: n })),
      el("ul", { class: "reqs" }, ...r.requirements.map((q) => el("li", {},
        el("span", { class: `status ${q.status}`, text: labels[q.status] }),
        el("div", {}, el("span", { text: q.requirement + (q.importance === "nice" ? " (preferred)" : "") }), el("small", { text: q.evidence }))))),
      r.score < 75 ? el("p", { class: "note", text: r.adaptability }) : null,
      r.closest_role !== "None" ? el("p", { class: "note", text: `Closest role he is looking for: ${r.closest_role}` }) : null,
      r.truncated ? el("p", { class: "note", text: "Only the first 6,000 characters were analysed." }) : null,
      el("div", { class: "fit-actions" },
        el("a", { class: "button solid", href: `mailto:${email}?subject=${subject}`, text: "Email Ankit" }), copy),
      el("p", { class: "fine", text: "A quick guide based on the checks above, not a hiring decision." }),
    ].filter(Boolean);
  }

  async function checkFit(jd) {
    if (busy) return;
    const mine = session;
    setBusy(true);
    addMessage("user", jd);
    const bubble = addMessage("bot", typing("Checking each requirement"));
    try {
      const res = await fetch("/api/fit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job_description: jd.slice(0, 20000) }) });
      if (!res.ok) throw new Error(await readError(res));
      const r = await res.json();
      if (mine !== session) return;
      bubble.replaceChildren(...fitCard(r));
      const gaps = r.requirements.filter((q) => q.status !== "met").map((q) => q.requirement).join("; ");
      history.push(
        { role: "user", content: `I shared a job description for: ${r.role_title}` },
        { role: "assistant", content: `Fit ${r.score}/100, ${r.fit_type}. ${r.summary} Not fully met: ${gaps || "none"}` });
      setMode("ask");
      bubble.scrollIntoView({ block: "start" });
    } catch (err) {
      if (mine !== session) return;
      bubble.className = "msg error";
      bubble.textContent = err instanceof TypeError ? "Connection problem. Check your internet and try again." : err.message;
      input.value = jd; // keep the text so it can be sent again
      grow();
    } finally {
      if (mine === session) setBusy(false);
    }
  }

  function setMode(next) {
    mode = next;
    for (const b of document.querySelectorAll("[data-mode]")) b.setAttribute("aria-pressed", String(b.dataset.mode === next));
    input.placeholder = next === "fit" ? "Paste the full job description here" : "Ask about his work";
    input.rows = next === "fit" ? 4 : 1;
    grow();
  }

  function grow() {
    input.style.height = "auto";
    if (input.value) input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }

  $("composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy || !profile) return;
    if (mode === "fit" && text.length < 80) {
      addMessage("error", "Paste more of the job description, including its requirements.");
      return;
    }
    input.value = "";
    grow();
    // A long paste is almost certainly a job description.
    if (mode === "fit" || text.length > 450) checkFit(text);
    else sendQuestion(text);
  });
  input.addEventListener("input", grow);
  input.addEventListener("keydown", (e) => {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && mode === "ask" && !touch) {
      e.preventDefault();
      $("composer").requestSubmit();
    }
  });
  for (const b of document.querySelectorAll("[data-mode]")) b.addEventListener("click", () => { setMode(b.dataset.mode); input.focus(); });
  $("fitEntry").addEventListener("click", () => { setMode("fit"); input.focus(); });
  $("reset").addEventListener("click", () => {
    session++;
    history = [];
    setBusy(false);
    $("messages").replaceChildren();
    $("welcome").hidden = false;
    $("reset").hidden = true;
    input.value = "";
    setMode("ask");
  });

  /* ---------- mobile full-screen chat ---------- */
  function showChat(open) {
    $("chat").classList.toggle("open", open);
    document.body.classList.toggle("chat-open", open);
    $("fab").setAttribute("aria-expanded", String(open));
    $("portfolio").inert = open;
  }
  function openChat() {
    if (wide.matches || $("chat").classList.contains("open")) return;
    window.history.pushState({ chat: true }, ""); // so the phone's back button closes the chat
    showChat(true);
    $("close").focus();
  }
  const closeChat = () => {
    if (window.history.state?.chat) window.history.back();
    else showChat(false);
  };
  $("fab").addEventListener("click", openChat);
  $("close").addEventListener("click", closeChat);
  window.addEventListener("popstate", (e) => showChat(!wide.matches && Boolean(e.state?.chat)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("chat").classList.contains("open")) closeChat(); });
  wide.addEventListener("change", () => { if (wide.matches) showChat(false); });

  /* ---------- start ---------- */
  fetch("/api/profile")
    .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .then((data) => { profile = data; renderStatic(); renderView(); })
    .catch(() => { $("summary").textContent = "The page could not load. Please refresh, or email ak8415129@gmail.com."; });
})();
