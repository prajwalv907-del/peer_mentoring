/* ==========================================================================
   CampusBridge — Native WebRTC One-to-One Video Call Client
   Uses existing Socket.IO server strictly for signaling (no media relay).
   ========================================================================== */

(() => {
  let socket = null;
  let peerConnection = null;
  let localStream = null;
  let cameraVideoTrack = null;
  let screenStream = null;
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];

  let callInfo = null;
  let sessionId = '';
  let myRole = '';
  let isMicMuted = false;
  let isCamOff = false;
  let isScreenSharing = false;
  let isCleaningUp = false;
  let makingOffer = false;
  let ignoreOffer = false;
  let pendingCandidates = [];
  let timerInterval = null;
  let reconnectTimer = null;
  let studentJoinedDuringCall = false;

  const localVideo = document.getElementById('local-video');
  const remoteVideo = document.getElementById('remote-video');
  const waitingOverlay = document.getElementById('waiting-overlay');
  const waitingTitle = document.getElementById('waiting-title');
  const waitingDesc = document.getElementById('waiting-desc');
  const statusPill = document.getElementById('call-status-pill');
  const banner = document.getElementById('call-banner');
  const timerEl = document.getElementById('call-timer');
  const btnMic = document.getElementById('btn-toggle-mic');
  const btnCam = document.getElementById('btn-toggle-cam');
  const btnScreen = document.getElementById('btn-toggle-screen');
  const btnLeave = document.getElementById('btn-leave-call');
  const btnEnd = document.getElementById('btn-end-session');

  function dashboardUrl() {
    return myRole === 'mentor' ? '/mentor-dashboard.html' : '/student-dashboard.html';
  }

  function showBanner(msg, isError = false) {
    banner.textContent = msg;
    banner.className = isError ? 'call-banner error' : 'call-banner';
  }

  function clearBanner() {
    banner.className = 'call-banner hidden';
    banner.textContent = '';
  }

  function setStatus(label, mode = '') {
    statusPill.textContent = label;
    statusPill.className = mode ? `call-status-pill ${mode}` : 'call-status-pill';
  }

  function startTimer(startIso) {
    if (timerInterval) clearInterval(timerInterval);
    const startMs = startIso ? new Date(startIso).getTime() : Date.now();
    const update = () => {
      const elapsed = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
      const h = Math.floor(elapsed / 3600);
      const m = Math.floor((elapsed % 3600) / 60);
      const s = elapsed % 60;
      const pad = (n) => String(n).padStart(2, '0');
      timerEl.textContent = h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
    };
    update();
    timerInterval = setInterval(update, 1000);
  }

  async function acquireLocalMedia() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showBanner('Your browser does not support camera/microphone access over this connection. Use HTTPS or localhost.', true);
      btnMic.disabled = true;
      btnCam.disabled = true;
      return null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true
      });
      cameraVideoTrack = stream.getVideoTracks()[0] || null;
      localVideo.srcObject = stream;
      return stream;
    } catch (err) {
      // Fallback: try audio-only if camera is unavailable or denied
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        localVideo.srcObject = audioStream;
        btnCam.disabled = true;
        isCamOff = true;
        showBanner('Camera unavailable. Continuing with audio only.');
        return audioStream;
      } catch (audioErr) {
        btnMic.disabled = true;
        btnCam.disabled = true;
        showBanner(
          `Microphone/camera access denied (${audioErr.name || err.name}). Allow permissions in browser settings to speak or share video.`,
          true
        );
        return null;
      }
    }
  }

  function closePeerConnection() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (peerConnection) {
      try {
        peerConnection.onicecandidate = null;
        peerConnection.ontrack = null;
        peerConnection.onconnectionstatechange = null;
        peerConnection.oniceconnectionstatechange = null;
        peerConnection.close();
      } catch {
        // Ignore close error
      }
      peerConnection = null;
    }
    pendingCandidates = [];
    if (remoteVideo.srcObject) {
      remoteVideo.srcObject = null;
    }
  }

  function ensurePeerConnection() {
    if (peerConnection) return peerConnection;

    const pc = new RTCPeerConnection({ iceServers });
    peerConnection = pc;

    if (localStream) {
      localStream.getTracks().forEach((track) => {
        pc.addTrack(track, localStream);
      });
    }

    // If screen sharing is active when peer reconnects, swap in screen track immediately
    if (isScreenSharing && screenStream) {
      const screenTrack = screenStream.getVideoTracks()[0];
      const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (videoSender && screenTrack) {
        videoSender.replaceTrack(screenTrack).catch(() => {});
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && socket && socket.connected) {
        socket.emit('video:ice-candidate', {
          sessionId,
          candidate: event.candidate
        });
      }
    };

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        remoteVideo.srcObject = event.streams[0];
      } else {
        const stream = remoteVideo.srcObject || new MediaStream();
        stream.addTrack(event.track);
        remoteVideo.srcObject = stream;
      }
      waitingOverlay.classList.add('hidden');
      setStatus('Connected', 'connected');
      clearBanner();
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        waitingOverlay.classList.add('hidden');
        setStatus('Connected', 'connected');
        clearBanner();
      } else if (state === 'connecting') {
        setStatus('Connecting...');
      } else if (state === 'disconnected' || state === 'failed') {
        setStatus('Reconnecting...', 'error');
        showBanner('Connection interrupted. Attempting to reconnect...');
        if (myRole === 'mentor' && !reconnectTimer && !isCleaningUp) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (peerConnection && socket && socket.connected) {
              sendOffer(true);
            }
          }, 2500);
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed' && myRole === 'mentor' && socket && socket.connected) {
        sendOffer(true);
      }
    };

    return pc;
  }

  async function flushPendingCandidates() {
    if (!peerConnection || !peerConnection.remoteDescription) return;
    const queue = pendingCandidates.slice();
    pendingCandidates = [];
    for (const candidate of queue) {
      try {
        await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('ICE candidate add warning:', err.message);
      }
    }
  }

  async function sendOffer(iceRestart = false) {
    if (!socket || !socket.connected || isCleaningUp) return;
    const pc = ensurePeerConnection();
    try {
      makingOffer = true;
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(offer);
      socket.emit('video:offer', {
        sessionId,
        sdp: pc.localDescription
      });
    } catch (err) {
      console.error('Offer error:', err.message);
      showBanner('Unable to negotiate video connection. Retrying...', true);
    } finally {
      makingOffer = false;
    }
  }

  function updateMicUi() {
    btnMic.classList.toggle('off', isMicMuted);
    btnMic.innerHTML = isMicMuted
      ? '<i data-lucide="mic-off"></i><span>Unmute</span>'
      : '<i data-lucide="mic"></i><span>Mute</span>';
    refreshIcons();
  }

  function updateCamUi() {
    btnCam.classList.toggle('off', isCamOff);
    btnCam.innerHTML = isCamOff
      ? '<i data-lucide="video-off"></i><span>Camera On</span>'
      : '<i data-lucide="video"></i><span>Camera Off</span>';
    refreshIcons();
  }

  function updateScreenUi() {
    btnScreen.classList.toggle('active', isScreenSharing);
    btnScreen.innerHTML = isScreenSharing
      ? '<i data-lucide="monitor-off"></i><span>Stop Sharing</span>'
      : '<i data-lucide="monitor-up"></i><span>Share Screen</span>';
    refreshIcons();
  }

  async function stopScreenShare() {
    if (!isScreenSharing) return;
    isScreenSharing = false;
    if (screenStream) {
      screenStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStream = null;
    }

    // Restore camera track cleanly
    if (peerConnection && cameraVideoTrack) {
      const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(cameraVideoTrack).catch(() => {});
      }
    }
    if (localStream) {
      localVideo.srcObject = localStream;
      localVideo.classList.add('mirrored');
    }
    updateScreenUi();
  }

  async function toggleScreenShare() {
    if (isScreenSharing) {
      await stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      showBanner('Screen sharing is not supported in this browser.', true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = stream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenStream = stream;
      isScreenSharing = true;

      if (peerConnection) {
        const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === 'video');
        if (videoSender) {
          await videoSender.replaceTrack(screenTrack);
        } else {
          peerConnection.addTrack(screenTrack, stream);
          if (myRole === 'mentor') await sendOffer(false);
        }
      }

      localVideo.srcObject = stream;
      localVideo.classList.remove('mirrored');
      screenTrack.onended = () => {
        stopScreenShare();
      };
      updateScreenUi();
    } catch (err) {
      if (err.name !== 'NotAllowedError') {
        showBanner('Unable to start screen sharing.', true);
      }
    }
  }

  function cleanupResources() {
    if (isCleaningUp) return;
    isCleaningUp = true;

    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    if (screenStream) {
      screenStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStream = null;
    }
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    cameraVideoTrack = null;
    localVideo.srcObject = null;

    closePeerConnection();

    if (socket) {
      try {
        socket.emit('video:leave', { sessionId });
        socket.off('video:peer-joined');
        socket.off('video:peer-left');
        socket.off('video:offer');
        socket.off('video:answer');
        socket.off('video:ice-candidate');
        socket.off('video:replaced');
        socket.off('session:ended');
        socket.disconnect();
      } catch {
        // Ignore cleanup errors
      }
      socket = null;
    }
  }

  function redirectAfterExit(message, isError = false) {
    cleanupResources();
    if (message) {
      showToast(message, isError ? 'error' : 'info', 2500);
    }
    setTimeout(() => {
      window.location.href = dashboardUrl();
    }, 350);
  }

  function openEndSessionConfirmModal() {
    return new Promise((resolve) => {
      const studentName = callInfo?.student?.name || 'Student';
      const defaultPresent = studentJoinedDuringCall || Boolean(callInfo?.student?.joinedAt);

      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3>End Mentoring Session?</h3>
            <button type="button" class="modal-close" data-cancel>×</button>
          </div>
          <div class="modal-body">
            <p class="text-secondary" style="font-size:0.92rem;">
              Ending this session will disconnect both participants, mark the session as <strong>Completed</strong>, and record attendance.
            </p>
            <label style="display:flex;align-items:center;gap:0.55rem;padding:0.75rem;border:1px solid var(--border);border-radius:var(--radius);cursor:pointer;background:var(--bg);">
              <input type="checkbox" id="confirm-student-attended" ${defaultPresent ? 'checked' : ''} />
              <span>Mark <strong>${escapeHtml(studentName)}</strong> as Present (Attended)</span>
            </label>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-cancel>Cancel</button>
            <button type="button" class="btn btn-danger" data-confirm>End Session</button>
          </div>
        </div>
      `;

      const cleanup = (res) => {
        backdrop.remove();
        resolve(res);
      };

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop || e.target.closest('[data-cancel]')) cleanup(null);
        if (e.target.closest('[data-confirm]')) {
          const checked = backdrop.querySelector('#confirm-student-attended').checked;
          cleanup({ confirmed: true, attended: checked });
        }
      });

      document.body.appendChild(backdrop);
    });
  }

  function setupSignaling() {
    socket = io({ withCredentials: true, transports: ['websocket', 'polling'] });

    const joinRoom = () => {
      socket.emit('video:join', { sessionId }, async (ack) => {
        if (!ack || !ack.ok) {
          showBanner(ack?.error || 'Unable to join video call room.', true);
          setStatus('Access Denied', 'error');
          setTimeout(() => redirectAfterExit(ack?.error, true), 2200);
          return;
        }

        if (ack.actualStartTime) {
          startTimer(ack.actualStartTime);
        }

        if (ack.peerPresent) {
          studentJoinedDuringCall = studentJoinedDuringCall || myRole === 'mentor';
          waitingTitle.textContent = 'Connecting to participant...';
          setStatus('Connecting...');
          ensurePeerConnection();
          // Deterministic single-offerer: mentor always initiates offer
          if (myRole === 'mentor') {
            await sendOffer(false);
          }
        } else {
          const otherLabel = myRole === 'mentor' ? callInfo.student.name : callInfo.mentor.name;
          waitingTitle.textContent = `Waiting for ${otherLabel} to join...`;
          waitingDesc.textContent = 'Keep this tab open. Audio and video will connect automatically.';
          setStatus('Waiting');
        }
      });
    };

    socket.on('connect', joinRoom);

    socket.on('connect_error', (err) => {
      setStatus('Reconnecting...', 'error');
      showBanner(`Signaling connection issue: ${err.message}`);
    });

    socket.on('video:peer-joined', async (peer) => {
      if (myRole === 'mentor' && peer.role === 'student') {
        studentJoinedDuringCall = true;
      }
      waitingOverlay.classList.remove('hidden');
      waitingTitle.textContent = `Connecting with ${peer.name}...`;
      setStatus('Connecting...');
      clearBanner();

      // Re-create PC cleanly for fresh rejoin handshake
      closePeerConnection();
      ensurePeerConnection();
      if (myRole === 'mentor') {
        await sendOffer(false);
      }
    });

    socket.on('video:peer-left', (peer) => {
      closePeerConnection();
      waitingOverlay.classList.remove('hidden');
      waitingTitle.textContent = `${peer.name || 'Participant'} left temporarily`;
      waitingDesc.textContent = 'The session stays In Progress until the mentor ends it. Waiting to reconnect...';
      setStatus('Waiting');
    });

    socket.on('video:offer', async ({ sdp }) => {
      if (!sdp || isCleaningUp) return;
      const pc = ensurePeerConnection();
      const polite = myRole === 'student';

      try {
        const offerCollision = makingOffer || pc.signalingState !== 'stable';
        ignoreOffer = !polite && offerCollision;
        if (ignoreOffer) return;

        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingCandidates();

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('video:answer', {
          sessionId,
          sdp: pc.localDescription
        });
      } catch (err) {
        console.error('Offer handling error:', err.message);
      }
    });

    socket.on('video:answer', async ({ sdp }) => {
      if (!sdp || !peerConnection || isCleaningUp) return;
      try {
        await peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingCandidates();
      } catch (err) {
        console.error('Answer handling error:', err.message);
      }
    });

    socket.on('video:ice-candidate', async ({ candidate }) => {
      if (!candidate || isCleaningUp) return;
      if (!peerConnection || !peerConnection.remoteDescription) {
        pendingCandidates.push(candidate);
        return;
      }
      try {
        await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        if (!ignoreOffer) {
          console.warn('ICE add error:', err.message);
        }
      }
    });

    socket.on('video:replaced', () => {
      redirectAfterExit('You joined this session from another tab or window.', true);
    });

    socket.on('session:ended', () => {
      redirectAfterExit('The mentoring session has ended.');
    });
  }

  async function init() {
    const params = new URLSearchParams(window.location.search);
    sessionId = (params.get('sessionId') || '').trim();
    if (!sessionId) {
      showBanner('Missing session ID in URL.', true);
      setStatus('Invalid Session', 'error');
      return;
    }

    try {
      const data = await API.get(`/api/sessions/${encodeURIComponent(sessionId)}/call`);
      callInfo = data.call;
      myRole = callInfo.myRole;
      iceServers = callInfo.iceServers || iceServers;
      studentJoinedDuringCall = Boolean(callInfo.student?.joinedAt);
    } catch (err) {
      showBanner(err.message || 'Unable to access this video call.', true);
      setStatus('Unavailable', 'error');
      setTimeout(() => {
        window.location.href = err.status === 401 ? '/login.html' : '/index.html';
      }, 2200);
      return;
    }

    document.getElementById('call-topic').textContent = callInfo.topic;
    document.getElementById('call-category').textContent = callInfo.category;
    document.getElementById('call-participants').textContent =
      `${callInfo.mentor.name} (Mentor) · ${callInfo.student.name} (Student)`;
    document.getElementById('local-name-tag').textContent =
      myRole === 'mentor' ? `${callInfo.mentor.name} (You)` : `${callInfo.student.name} (You)`;
    document.getElementById('remote-name-tag').textContent =
      myRole === 'mentor' ? callInfo.student.name : callInfo.mentor.name;

    if (myRole === 'mentor') {
      btnEnd.classList.remove('hidden');
      btnLeave.querySelector('span').textContent = 'Leave Temporarily';
    } else {
      btnLeave.querySelector('span').textContent = 'Leave Call';
    }

    if (callInfo.actualStartTime) {
      startTimer(callInfo.actualStartTime);
    }

    localStream = await acquireLocalMedia();
    setupSignaling();

    btnMic.addEventListener('click', () => {
      if (!localStream) return;
      isMicMuted = !isMicMuted;
      localStream.getAudioTracks().forEach((t) => {
        t.enabled = !isMicMuted;
      });
      updateMicUi();
    });

    btnCam.addEventListener('click', () => {
      if (!cameraVideoTrack) return;
      isCamOff = !isCamOff;
      cameraVideoTrack.enabled = !isCamOff;
      updateCamUi();
    });

    btnScreen.addEventListener('click', toggleScreenShare);

    btnLeave.addEventListener('click', () => {
      redirectAfterExit('You left the call.');
    });

    btnEnd.addEventListener('click', async () => {
      const choice = await openEndSessionConfirmModal();
      if (!choice || !choice.confirmed) return;

      btnEnd.disabled = true;
      try {
        await API.patch(`/api/sessions/${encodeURIComponent(sessionId)}/end`, {
          attendance: [
            {
              studentId: callInfo.student.id,
              status: choice.attended ? 'present' : 'absent'
            }
          ]
        });
        redirectAfterExit('Session ended and attendance saved.');
      } catch (err) {
        btnEnd.disabled = false;
        showBanner(err.message || 'Unable to end session.', true);
      }
    });

    window.addEventListener('beforeunload', cleanupResources);
    refreshIcons();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
