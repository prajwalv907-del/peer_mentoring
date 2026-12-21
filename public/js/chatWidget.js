/* ==========================================================================
   CampusBridge — Reusable Accepted-Connection Socket.IO Chat Widget
   Used by both student-dashboard.html and mentor-dashboard.html.
   ========================================================================== */

function createChatWidget({ currentUser, onUnreadChange, onSessionEvent }) {
  let socket = null;
  let connections = [];
  let activePeerId = null;
  let activeMessages = [];
  let typingTimer = null;
  let isSendingTyping = false;

  const container = document.getElementById('chat-container');
  const listEl = document.getElementById('conversation-list');
  const emptyEl = document.getElementById('chat-empty');
  const threadEl = document.getElementById('chat-thread');
  const peerAvatar = document.getElementById('chat-peer-avatar');
  const peerName = document.getElementById('chat-peer-name');
  const peerStatus = document.getElementById('chat-peer-status');
  const messagesEl = document.getElementById('chat-messages');
  const typingEl = document.getElementById('typing-indicator');
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const sendBtn = document.getElementById('chat-send-btn');
  const backBtn = document.getElementById('chat-back-btn');

  function updateUnreadBadge() {
    const total = connections.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
    const badge = document.getElementById('nav-unread-badge');
    if (badge) {
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.classList.toggle('hidden', total === 0);
    }
    if (typeof onUnreadChange === 'function') onUnreadChange(total);
  }

  function renderConnections() {
    if (!listEl) return;
    if (connections.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="margin:1rem;padding:1.5rem 1rem;">
          <div class="empty-state-icon"><i data-lucide="message-square"></i></div>
          <h3 style="font-size:0.95rem;">No conversations yet</h3>
          <p style="font-size:0.84rem;margin:0;">
            ${currentUser.role === 'student'
              ? 'Send a mentoring request from Search. Accepted mentors appear here.'
              : 'Accept a student request from Requests to start chatting.'}
          </p>
        </div>
      `;
      refreshIcons();
      updateUnreadBadge();
      return;
    }

    listEl.innerHTML = connections
      .map((c) => {
        const p = c.peer;
        const active = String(p.id) === String(activePeerId);
        return `
          <button type="button" class="conversation-item ${active ? 'active' : ''}" data-peer-id="${escapeHtml(p.id)}">
            <div class="conversation-avatar-wrap">
              ${renderAvatar(p.name)}
              <span class="online-dot ${p.isOnline ? 'online' : ''}"></span>
            </div>
            <div class="conversation-body">
              <div class="conversation-top">
                <span class="conversation-name">${escapeHtml(p.name)}</span>
                <span class="conversation-time">${escapeHtml(c.lastMessageAt ? formatRelativeTime(c.lastMessageAt) : '')}</span>
              </div>
              <div class="conversation-bottom">
                <span class="conversation-preview">${escapeHtml(c.lastMessage || 'Say hello!')}</span>
                ${c.unreadCount > 0 ? `<span class="unread-pill">${c.unreadCount > 99 ? '99+' : c.unreadCount}</span>` : ''}
              </div>
            </div>
          </button>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-peer-id]').forEach((btn) => {
      btn.addEventListener('click', () => selectPeer(btn.dataset.peerId));
    });
    updateUnreadBadge();
  }

  function updatePeerHeader(conn) {
    if (!conn) return;
    const p = conn.peer;
    peerAvatar.textContent = (p.name || '?').trim().split(/\s+/).slice(0, 2).map((x) => x[0].toUpperCase()).join('');
    peerName.textContent = p.name;
    const meta = p.role === 'student'
      ? `${p.usn || ''} · Sem ${p.semester || ''}`
      : `${p.department || ''} · Year ${p.currentYear || ''}`;
    peerStatus.innerHTML = `<span class="online-dot ${p.isOnline ? 'online' : ''}"></span><span>${p.isOnline ? 'Online' : 'Offline'} · ${escapeHtml(meta)}</span>`;
  }

  function renderMessages() {
    if (!messagesEl) return;
    if (activeMessages.length === 0) {
      messagesEl.innerHTML = '<div class="chat-empty"><p class="text-muted">No messages yet. Start the conversation!</p></div>';
      return;
    }

    let lastDate = '';
    const html = [];
    for (const m of activeMessages) {
      const dateLabel = formatDate(m.createdAt);
      if (dateLabel !== lastDate) {
        lastDate = dateLabel;
        html.push(`<div class="chat-date-divider">${escapeHtml(dateLabel)}</div>`);
      }
      const isOut = String(m.senderId) === String(currentUser.id);
      html.push(`
        <div class="message-row ${isOut ? 'outgoing' : 'incoming'}">
          <div class="message-bubble">${escapeHtml(m.message)}</div>
          <div class="message-meta">
            <span>${escapeHtml(formatTime(m.createdAt))}</span>
            ${isOut ? `<span class="message-read-status ${m.isRead ? 'read' : ''}">${m.isRead ? 'Read' : 'Sent'}</span>` : ''}
          </div>
        </div>
      `);
    }
    messagesEl.innerHTML = html.join('');
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  async function loadConnections() {
    try {
      const data = await API.get('/api/messages/connections');
      connections = data.connections || [];
      renderConnections();
      if (activePeerId) {
        const active = connections.find((c) => String(c.peer.id) === String(activePeerId));
        if (active) updatePeerHeader(active);
      }
    } catch (err) {
      showToast(err.message || 'Unable to load conversations.', 'error');
    }
  }

  async function selectPeer(peerId) {
    activePeerId = String(peerId);
    let conn = connections.find((c) => String(c.peer.id) === activePeerId);
    if (!conn) {
      await loadConnections();
      conn = connections.find((c) => String(c.peer.id) === activePeerId);
    }
    if (!conn) {
      showToast('This connection is not available for messaging.', 'error');
      return;
    }

    emptyEl.classList.add('hidden');
    threadEl.classList.remove('hidden');
    container.classList.add('showing-thread');
    typingEl.textContent = '';

    updatePeerHeader(conn);
    renderConnections();
    messagesEl.innerHTML = '<div class="chat-empty"><p class="text-muted">Loading messages...</p></div>';

    try {
      const data = await API.get(`/api/messages/${encodeURIComponent(activePeerId)}`);
      activeMessages = data.messages || [];
      renderMessages();

      if (conn.unreadCount > 0) {
        await API.patch(`/api/messages/${encodeURIComponent(activePeerId)}/read`, {});
        conn.unreadCount = 0;
        renderConnections();
      }
    } catch (err) {
      messagesEl.innerHTML = `<div class="alert alert-danger" style="margin:1rem;">${escapeHtml(err.message)}</div>`;
    }
  }

  function connect() {
    if (typeof io !== 'function') return;
    socket = io({ withCredentials: true, transports: ['websocket', 'polling'] });

    socket.on('new_message', (msg) => {
      const isMine = String(msg.senderId) === String(currentUser.id);
      const otherId = isMine ? String(msg.receiverId) : String(msg.senderId);

      if (otherId === String(activePeerId)) {
        if (!activeMessages.some((m) => String(m.id) === String(msg.id))) {
          activeMessages.push(msg);
          renderMessages();
        }
        typingEl.textContent = '';
        if (!isMine) {
          socket.emit('mark_read', { peerId: activePeerId });
        }
      }
      loadConnections();
    });

    socket.on('messages_read', ({ readBy }) => {
      if (String(readBy) === String(activePeerId)) {
        activeMessages = activeMessages.map((m) =>
          String(m.senderId) === String(currentUser.id) ? { ...m, isRead: true } : m
        );
        renderMessages();
      }
    });

    socket.on('user:status', ({ userId, isOnline }) => {
      connections = connections.map((c) =>
        String(c.peer.id) === String(userId) ? { ...c, peer: { ...c.peer, isOnline } } : c
      );
      renderConnections();
      if (String(userId) === String(activePeerId)) {
        const active = connections.find((c) => String(c.peer.id) === String(activePeerId));
        if (active) updatePeerHeader(active);
      }
    });

    socket.on('typing', ({ userId, isTyping }) => {
      if (String(userId) === String(activePeerId)) {
        const active = connections.find((c) => String(c.peer.id) === String(activePeerId));
        typingEl.textContent = isTyping ? `${active?.peer?.name || 'User'} is typing...` : '';
      }
    });

    // Forward real-time session start/end events through the existing Socket.IO connection
    socket.on('session:started', (payload) => {
      if (typeof onSessionEvent === 'function') onSessionEvent('started', payload);
    });
    socket.on('session:ended', (payload) => {
      if (typeof onSessionEvent === 'function') onSessionEvent('ended', payload);
    });
  }

  backBtn?.addEventListener('click', () => container.classList.remove('showing-thread'));

  input?.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    if (socket && activePeerId) {
      if (!isSendingTyping) {
        isSendingTyping = true;
        socket.emit('typing', { receiverId: activePeerId, isTyping: true });
      }
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => {
        isSendingTyping = false;
        socket.emit('typing', { receiverId: activePeerId, isTyping: false });
      }, 1400);
    }
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || !activePeerId) return;
    if (!socket || !socket.connected) {
      showToast('Reconnecting to chat server. Please retry.', 'warning');
      return;
    }

    sendBtn.disabled = true;
    isSendingTyping = false;
    socket.emit('typing', { receiverId: activePeerId, isTyping: false });
    socket.emit('send_message', { receiverId: activePeerId, message: text }, (ack) => {
      sendBtn.disabled = false;
      if (!ack || !ack.ok) {
        showToast(ack?.error || 'Failed to send message.', 'error');
        return;
      }
      input.value = '';
      input.style.height = 'auto';
      if (ack.message && !activeMessages.some((m) => String(m.id) === String(ack.message.id))) {
        activeMessages.push(ack.message);
        renderMessages();
      }
    });
  });

  connect();
  return { loadConnections, selectPeer };
}

window.createChatWidget = createChatWidget;
