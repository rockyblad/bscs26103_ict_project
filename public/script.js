(() => {
  "use strict";

  const elements = {
    appShell: document.querySelector(".app-shell"),
    constellationCanvas: document.getElementById("constellationCanvas"),
    sidebar: document.getElementById("sidebar"),
    sidebarBackdrop: document.getElementById("sidebarBackdrop"),
    openSidebarBtn: document.getElementById("openSidebarBtn"),
    closeSidebarBtn: document.getElementById("closeSidebarBtn"),
    newSessionBtn: document.getElementById("newSessionBtn"),
    clearThreadBtn: document.getElementById("clearThreadBtn"),
    sessionList: document.getElementById("sessionList"),
    activeSessionTitle: document.getElementById("activeSessionTitle"),
    sessionIdBadge: document.getElementById("sessionIdBadge"),
    chatViewport: document.getElementById("chatViewport"),
    emptyState: document.getElementById("emptyState"),
    chatStream: document.getElementById("chatStream"),
    chatForm: document.getElementById("chatForm"),
    messageInput: document.getElementById("messageInput"),
    sendBtn: document.getElementById("sendBtn"),
    statusIndicator: document.getElementById("statusIndicator"),
  };

  const TUTOR_SIGIL_SVG = `
    <svg class="msg-role-sigil" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <polygon points="10,2 18,10 10,18 2,10" stroke="currentColor" stroke-width="1.3" fill="rgba(196, 30, 58, 0.16)" />
      <circle cx="10" cy="10" r="2.2" fill="currentColor" />
    </svg>
  `;

  /** @type {Array<{ id: string, title: string, createdAt: Date, messages: Array<{ role: 'user'|'bot', text: string, time: string, isError?: boolean }> }>} */
  const sessions = [];
  let activeSessionId = null;
  let isSending = false;

  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "sid-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function formatTime(date) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatInline(escapedText) {
    const codeTokens = [];
    let output = escapedText.replace(/`([^`\n]+)`/g, (_, code) => {
      const token = `@@CODE_${codeTokens.length}@@`;
      codeTokens.push(`<code>${code}</code>`);
      return token;
    });

    output = output
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");

    codeTokens.forEach((html, idx) => {
      output = output.replace(`@@CODE_${idx}@@`, html);
    });

    return output;
  }

  function renderProseHtml(rawText) {
    const blocks = [];
    const codeBlockRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
    let lastIndex = 0;
    let match;

    while ((match = codeBlockRegex.exec(rawText)) !== null) {
      if (match.index > lastIndex) {
        blocks.push({ type: "text", content: rawText.slice(lastIndex, match.index) });
      }
      blocks.push({ type: "code", content: match[2].replace(/\n$/, "") });
      lastIndex = codeBlockRegex.lastIndex;
    }

    if (lastIndex < rawText.length) {
      blocks.push({ type: "text", content: rawText.slice(lastIndex) });
    }

    return blocks
      .map((block) => {
        if (block.type === "code") {
          return `<pre><code>${escapeHtml(block.content)}</code></pre>`;
        }
        return renderTextBlock(block.content);
      })
      .join("");
  }

  function renderTextBlock(text) {
    const lines = text.split(/\r?\n/);
    const htmlParts = [];
    let listType = null;
    let paragraphLines = [];

    function flushParagraph() {
      if (paragraphLines.length === 0) return;
      const joined = paragraphLines.map((line) => formatInline(escapeHtml(line))).join("<br>");
      htmlParts.push(`<p>${joined}</p>`);
      paragraphLines = [];
    }

    function closeList() {
      if (!listType) return;
      htmlParts.push(`</${listType}>`);
      listType = null;
    }

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      const trimmed = line.trim();

      if (!trimmed) {
        flushParagraph();
        closeList();
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        flushParagraph();
        closeList();
        const tag = headingMatch[1].length <= 3 ? "h3" : "h4";
        htmlParts.push(`<${tag}>${formatInline(escapeHtml(headingMatch[2]))}</${tag}>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        flushParagraph();
        if (listType !== "ul") {
          closeList();
          listType = "ul";
          htmlParts.push("<ul>");
        }
        htmlParts.push(`<li>${formatInline(escapeHtml(ulMatch[1]))}</li>`);
        continue;
      }

      const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        flushParagraph();
        if (listType !== "ol") {
          closeList();
          listType = "ol";
          htmlParts.push("<ol>");
        }
        htmlParts.push(`<li>${formatInline(escapeHtml(olMatch[1]))}</li>`);
        continue;
      }

      closeList();
      paragraphLines.push(trimmed);
    }

    flushParagraph();
    closeList();
    return htmlParts.join("");
  }

  function getActiveSession() {
    return sessions.find((s) => s.id === activeSessionId) || null;
  }

  function createSession(switchTo = true) {
    const session = {
      id: generateId(),
      title: "Untitled Discourse",
      createdAt: new Date(),
      messages: [],
    };
    sessions.unshift(session);
    if (switchTo) {
      activeSessionId = session.id;
      renderAll();
    } else {
      renderSidebar();
    }
    return session;
  }

  function setActiveSession(id) {
    if (isSending || id === activeSessionId) return;
    activeSessionId = id;
    closeMobileSidebar();
    renderAll();
    elements.messageInput.focus();
  }

  function renderSidebar() {
    elements.sessionList.innerHTML = "";
    for (const session of sessions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "session-item" + (session.id === activeSessionId ? " is-active" : "");
      btn.addEventListener("click", () => setActiveSession(session.id));

      const titleEl = document.createElement("span");
      titleEl.className = "session-item-title";
      titleEl.textContent = session.title;

      const metaEl = document.createElement("span");
      metaEl.className = "session-item-meta";
      const count = Math.ceil(session.messages.length / 2);
      metaEl.innerHTML = `<span>${count} ${count === 1 ? "turn" : "turns"}</span><span>${formatTime(session.createdAt)}</span>`;

      btn.appendChild(titleEl);
      btn.appendChild(metaEl);
      elements.sessionList.appendChild(btn);
    }
  }

  function renderTopbar(session) {
    elements.activeSessionTitle.textContent = session ? session.title : "Untitled Discourse";
    elements.sessionIdBadge.textContent = session ? `SID · ${session.id.slice(0, 8).toUpperCase()}` : "SID · ----";
  }

  function createCopyButton(textToCopy) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "msg-action-btn";
    btn.textContent = "Copy";

    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(textToCopy);
        btn.textContent = "Copied";
        btn.classList.add("is-copied");
        setTimeout(() => {
          btn.textContent = "Copy";
          btn.classList.remove("is-copied");
        }, 1600);
      } catch {
        btn.textContent = "Unavailable";
        setTimeout(() => {
          btn.textContent = "Copy";
        }, 1600);
      }
    });

    return btn;
  }

  function buildMessageElement(msg) {
    const row = document.createElement("article");
    row.className = "msg-row " + (msg.role === "user" ? "is-user" : "is-bot");

    const header = document.createElement("div");
    header.className = "msg-header";

    const roleLabel = document.createElement("span");
    roleLabel.className = "msg-role";
    roleLabel.innerHTML =
      msg.role === "user"
        ? `<span>Query</span>`
        : `${TUTOR_SIGIL_SVG}<span>Tutor</span>`;

    const timeEl = document.createElement("span");
    timeEl.className = "msg-time";
    timeEl.textContent = msg.time;

    header.appendChild(roleLabel);
    header.appendChild(timeEl);
    row.appendChild(header);

    if (msg.role === "user") {
      const card = document.createElement("div");
      card.className = "msg-card-user";
      card.textContent = msg.text;
      row.appendChild(card);
    } else {
      const card = document.createElement("div");
      card.className = "msg-card-bot prose" + (msg.isError ? " is-error" : "");
      card.innerHTML = renderProseHtml(msg.text);
      row.appendChild(card);

      if (!msg.isError) {
        const actions = document.createElement("div");
        actions.className = "msg-actions";
        actions.appendChild(createCopyButton(msg.text));
        row.appendChild(actions);
      }
    }

    return row;
  }

  function createThinkingElement() {
    const row = document.createElement("article");
    row.className = "msg-row is-bot";
    row.id = "thinkingRow";

    const header = document.createElement("div");
    header.className = "msg-header";
    header.innerHTML = `<span class="msg-role">${TUTOR_SIGIL_SVG}<span>Tutor</span></span>`;

    const card = document.createElement("div");
    card.className = "msg-card-bot";
    card.innerHTML = `
      <div class="thinking-indicator">
        <span>Synthesizing response</span>
        <span class="thinking-dots" aria-hidden="true"><span></span><span></span><span></span></span>
      </div>
    `;

    row.appendChild(header);
    row.appendChild(card);
    return row;
  }

  function scrollToBottom() {
    elements.chatViewport.scrollTop = elements.chatViewport.scrollHeight;
  }

  function renderTranscript(session) {
    const hasMessages = Boolean(session && session.messages.length > 0);
    elements.appShell.classList.toggle("has-messages", hasMessages);
    elements.emptyState.hidden = hasMessages;
    elements.chatStream.hidden = !hasMessages;
    elements.chatStream.innerHTML = "";

    if (!hasMessages) return;

    for (const msg of session.messages) {
      elements.chatStream.appendChild(buildMessageElement(msg));
    }
    scrollToBottom();
  }

  function renderAll() {
    const session = getActiveSession();
    renderSidebar();
    renderTopbar(session);
    renderTranscript(session);
  }

  function setStatus(text, busy = false) {
    elements.statusIndicator.textContent = text;
    elements.statusIndicator.classList.toggle("is-busy", busy);
  }

  function updateComposerState() {
    const hasText = elements.messageInput.value.trim().length > 0;
    elements.sendBtn.disabled = isSending || !hasText;
  }

  function autoResizeInput() {
    const input = elements.messageInput;
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 180) + "px";
    updateComposerState();
  }

  function deriveTitle(text) {
    const cleaned = text.replace(/\s+/g, " ").trim();
    return cleaned.length > 42 ? cleaned.slice(0, 42) + "…" : cleaned;
  }

  async function submitQuestion(rawText) {
    const text = rawText.trim();
    if (!text || isSending) return;

    let session = getActiveSession();
    if (!session) {
      session = createSession(true);
    }

    if (session.messages.length === 0) {
      session.title = deriveTitle(text);
    }

    session.messages.push({
      role: "user",
      text,
      time: formatTime(new Date()),
    });

    elements.messageInput.value = "";
    autoResizeInput();

    isSending = true;
    updateComposerState();
    setStatus("Synthesizing response…", true);
    renderAll();

    const thinkingEl = createThinkingElement();
    elements.chatStream.appendChild(thinkingEl);
    scrollToBottom();

    try {
      const response = await fetch("/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          session_id: session.id,
        }),
      });

      if (!response.ok) {
        throw new Error(`Server returned HTTP ${response.status}`);
      }

      const data = await response.json();
      const answerText =
        data && typeof data.answer === "string" && data.answer.trim()
          ? data.answer
          : "No response text was returned.";

      session.messages.push({
        role: "bot",
        text: answerText,
        time: formatTime(new Date()),
      });
      setStatus("Ready", false);
    } catch (err) {
      session.messages.push({
        role: "bot",
        text: `Unable to reach the tutor service (${err.message}). Verify the backend server is running and try again.`,
        time: formatTime(new Date()),
        isError: true,
      });
      setStatus("Connection error", false);
    } finally {
      isSending = false;
      updateComposerState();
      renderAll();
      elements.messageInput.focus();
    }
  }

  function openMobileSidebar() {
    elements.sidebar.classList.add("is-open");
    elements.sidebarBackdrop.hidden = false;
  }

  function closeMobileSidebar() {
    elements.sidebar.classList.remove("is-open");
    elements.sidebarBackdrop.hidden = true;
  }

  /* Subtle ambient constellation / synaptic manifold graphic */
  function initConstellation() {
    const canvas = elements.constellationCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReducedMotion =
      window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let nodes = [];
    const pointer = { x: -9999, y: -9999 };
    let rafId = null;

    function buildNodes() {
      const count = Math.min(46, Math.max(18, Math.floor((width * height) / 34000)));
      nodes = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.22,
        vy: (Math.random() - 0.5) * 0.22,
        r: i % 5 === 0 ? 2.1 : 1.35,
        crimson: i % 4 === 0,
      }));
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildNodes();
    }

    function drawFrame() {
      ctx.clearRect(0, 0, width, height);
      const maxDist = 148;

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        if (!prefersReducedMotion) {
          a.x += a.vx;
          a.y += a.vy;
          if (a.x < 0 || a.x > width) a.vx *= -1;
          if (a.y < 0 || a.y > height) a.vy *= -1;
        }

        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist < maxDist) {
            const alpha = (1 - dist / maxDist) * (a.crimson || b.crimson ? 0.16 : 0.065);
            ctx.strokeStyle =
              a.crimson || b.crimson
                ? `rgba(224, 40, 71, ${alpha.toFixed(3)})`
                : `rgba(242, 240, 236, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }

        const pDist = Math.hypot(a.x - pointer.x, a.y - pointer.y);
        if (pDist < 170) {
          const pAlpha = (1 - pDist / 170) * 0.24;
          ctx.strokeStyle = `rgba(224, 40, 71, ${pAlpha.toFixed(3)})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(pointer.x, pointer.y);
          ctx.stroke();
        }
      }

      for (const n of nodes) {
        ctx.fillStyle = n.crimson ? "rgba(224, 40, 71, 0.55)" : "rgba(242, 240, 236, 0.26)";
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function tick() {
      if (!document.hidden) {
        drawFrame();
      }
      rafId = window.requestAnimationFrame(tick);
    }

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("mousemove", (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    });
    window.addEventListener("mouseleave", () => {
      pointer.x = -9999;
      pointer.y = -9999;
    });

    if (prefersReducedMotion) {
      drawFrame();
    } else {
      rafId = window.requestAnimationFrame(tick);
    }

    window.addEventListener("beforeunload", () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    });
  }

  function bindEvents() {
    elements.chatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      submitQuestion(elements.messageInput.value);
    });

    elements.messageInput.addEventListener("input", autoResizeInput);

    elements.messageInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        submitQuestion(elements.messageInput.value);
      }
    });

    elements.newSessionBtn.addEventListener("click", () => {
      if (isSending) return;
      createSession(true);
      closeMobileSidebar();
      elements.messageInput.focus();
    });

    elements.clearThreadBtn.addEventListener("click", () => {
      if (isSending) return;
      createSession(true);
      elements.messageInput.focus();
    });

    document.querySelectorAll(".starter-card").forEach((card) => {
      card.addEventListener("click", () => {
        const prompt = card.getAttribute("data-prompt");
        if (prompt) submitQuestion(prompt);
      });
    });

    elements.openSidebarBtn.addEventListener("click", openMobileSidebar);
    elements.closeSidebarBtn.addEventListener("click", closeMobileSidebar);
    elements.sidebarBackdrop.addEventListener("click", closeMobileSidebar);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMobileSidebar();
    });
  }

  function init() {
    bindEvents();
    initConstellation();
    createSession(true);
    updateComposerState();
    elements.messageInput.focus();
  }

  init();
})();
