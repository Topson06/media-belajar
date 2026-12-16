    (() => {
      'use strict';

      /* =================================================================
         1. AUDIO ENGINE & SPEECH NARASI (P2)
         ================================================================= */
      let isMuted = false;
      let audioCtx = null;

      function getAudioCtx() {
        if (!audioCtx) {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (Ctx) audioCtx = new Ctx();
        }
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        return audioCtx;
      }

      function playTone(freq, duration = 0.12, type = 'sine', gainVal = 0.12, delay = 0) {
        if (isMuted) return;
        const ctx = getAudioCtx();
        if (!ctx) return;
        try {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = type;
          osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
          gain.gain.setValueAtTime(gainVal, ctx.currentTime + delay);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + duration);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(ctx.currentTime + delay);
          osc.stop(ctx.currentTime + delay + duration);
        } catch (e) {}
      }

      /* ---- Pembaca suara Bahasa Indonesia ----
         Urutan: (1) suara id-ID bawaan browser/perangkat,
                 (2) suara Indonesia online bila ada internet,
                 (3) suara Melayu (ms) yang mirip, (4) pemberitahuan.
         Teks dipecah per kalimat agar tidak terpotong di Chrome/Android. */
      const synth = ('speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined')
        ? window.speechSynthesis : null;
      let speechToken = 0;
      let speechKey = null;
      let speechBtn = null;
      let speechAudio = null;
      let activeUtter = null;
      let voicesPromise = null;
      let lastVoiceNotice = 0;

      function loadVoices() {
        if (!synth) return Promise.resolve([]);
        const now = synth.getVoices() || [];
        if (now.length) return Promise.resolve(now);
        if (voicesPromise) return voicesPromise;
        voicesPromise = new Promise(resolve => {
          let finished = false;
          const finish = () => {
            if (finished) return;
            finished = true;
            if (synth.removeEventListener) synth.removeEventListener('voiceschanged', finish);
            voicesPromise = null;
            resolve(synth.getVoices() || []);
          };
          if (synth.addEventListener) synth.addEventListener('voiceschanged', finish);
          else synth.onvoiceschanged = finish;
          setTimeout(finish, 1500);
        });
        return voicesPromise;
      }

      // Pemanasan: sebagian browser baru mengisi daftar suara setelah dipanggil sekali.
      if (synth) loadVoices();

      function pickIndonesianVoice(voices) {
        const isId = v => /^id([-_]|$)/i.test(v.lang || '') || /indonesia/i.test(v.name || '');
        const list = (voices || []).filter(isId);
        if (!list.length) return null;
        const score = v => {
          let s = 0;
          if (/^id[-_]id$/i.test(v.lang || '')) s += 4;
          if (/natural|online/i.test(v.name || '')) s += 3;
          if (/google/i.test(v.name || '')) s += 2;
          if (/gadis|damayanti|andika|ardi/i.test(v.name || '')) s += 1;
          if (v.localService) s += 0.5;
          return s;
        };
        return list.sort((a, b) => score(b) - score(a))[0];
      }

      function prepareSpeechText(text) {
        return String(text || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\bE\. coli\b/g, 'I koli')
          .replace(/\bBAB\b/g, 'buang air besar')
          .replace(/^\s*(\d+)\.\s+/, 'Tahap $1, ')
          .replace(/&amp;|&/g, ' dan ')
          .replace(/\s*[→➜]\s*/g, ' ke ')
          .replace(/\s+/g, ' ')
          .trim();
      }

      function toSpeechChunks(text, max = 170) {
        const clean = prepareSpeechText(text);
        if (!clean) return [];
        const sentences = clean.match(/[^.!?;:]+[.!?;:]*\s*/g) || [clean];
        const chunks = [];
        let buf = '';
        sentences.forEach(raw => {
          const s = raw.trim();
          if (!s) return;
          if ((buf + ' ' + s).trim().length <= max) { buf = (buf + ' ' + s).trim(); return; }
          if (buf) chunks.push(buf);
          buf = '';
          if (s.length <= max) { buf = s; return; }
          let rest = s;
          while (rest.length > max) {
            let cut = rest.lastIndexOf(',', max);
            if (cut < 40) cut = rest.lastIndexOf(' ', max);
            if (cut < 1) cut = max;
            chunks.push(rest.slice(0, cut + 1).trim());
            rest = rest.slice(cut + 1).trim();
          }
          buf = rest;
        });
        if (buf) chunks.push(buf);
        return chunks;
      }

      function speakWithVoice(chunks, voice, token) {
        return new Promise(resolve => {
          let i = 0;
          const next = () => {
            if (token !== speechToken || i >= chunks.length) { resolve(); return; }
            const u = new SpeechSynthesisUtterance(chunks[i++]);
            u.lang = voice && voice.lang ? String(voice.lang).replace('_', '-') : 'id-ID';
            if (voice) u.voice = voice;
            u.rate = 0.92;
            u.pitch = 1;
            u.volume = 1;
            u.onend = next;
            u.onerror = (e) => {
              if (e && (e.error === 'canceled' || e.error === 'interrupted')) { resolve(); return; }
              next();
            };
            activeUtter = u; // simpan referensi agar tidak dibuang pembersih memori (bug Chrome)
            synth.speak(u);
          };
          next();
        });
      }

      function playOnlineChunk(text, token) {
        return new Promise(resolve => {
          if (token !== speechToken) { resolve('cancel'); return; }
          const audio = new Audio();
          speechAudio = audio;
          let settled = false;
          let stallTimer = null;
          const done = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(stallTimer);
            resolve(result);
          };
          stallTimer = setTimeout(() => { try { audio.pause(); } catch (e) {} done('error'); }, 9000);
          audio.addEventListener('playing', () => clearTimeout(stallTimer));
          audio.onended = () => done('ended');
          audio.onerror = () => done('error');
          audio.defaultPlaybackRate = 0.95;
          audio.playbackRate = 0.95;
          audio.src = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=id&q=' + encodeURIComponent(text);
          const p = audio.play();
          if (p && p.catch) p.catch(() => done('error'));
        });
      }

      async function speakOnline(chunks, token) {
        for (let i = 0; i < chunks.length; i++) {
          if (token !== speechToken) return true;
          const result = await playOnlineChunk(chunks[i], token);
          if (result === 'cancel') return true;
          if (result === 'error') return i > 0; // gagal di awal = coba cara lain
        }
        return true;
      }

      function notifyNoIndonesianVoice() {
        const now = Date.now();
        if (now - lastVoiceNotice < 8000) return;
        lastVoiceNotice = now;
        showToast('Suara Indonesia belum tersedia', 'Sambungkan internet, atau pasang suara Bahasa Indonesia di pengaturan teks-ke-ucapan perangkat.');
      }

      async function runSpeech(text, token) {
        const chunks = toSpeechChunks(text);
        if (!chunks.length) return;
        const voices = await loadVoices();
        if (token !== speechToken) return;

        const idVoice = pickIndonesianVoice(voices);
        if (idVoice && synth) { await speakWithVoice(chunks, idVoice, token); return; }

        if (navigator.onLine !== false) {
          const ok = await speakOnline(chunks, token);
          if (ok || token !== speechToken) return;
        }

        const msVoice = (voices || []).find(v => /^ms([-_]|$)/i.test(v.lang || ''));
        if (msVoice && synth) { await speakWithVoice(chunks, msVoice, token); return; }

        // Daftar suara kosong (beberapa browser): biarkan mesin bawaan memilih lewat lang id-ID.
        if (synth && (!voices || voices.length === 0)) { await speakWithVoice(chunks, null, token); return; }

        notifyNoIndonesianVoice();
      }

      function setSpeakingUI(on) {
        const pill = document.getElementById('speechPill');
        if (pill) pill.classList.toggle('show', on);
        if (speechBtn) speechBtn.classList.toggle('is-speaking', on);
      }

      function speakText(text, btn) {
        if (isMuted) return;
        const key = String(text || '');
        if (speechKey === key) { stopSpeak(); return; } // klik lagi = berhenti
        stopSpeak();
        const token = ++speechToken;
        speechKey = key;
        speechBtn = btn || null;
        setSpeakingUI(true);
        setTimeout(() => {
          if (token !== speechToken) return;
          runSpeech(key, token)
            .catch(e => console.warn('Pembaca suara tidak dapat dijalankan:', e))
            .then(() => {
              if (token === speechToken) {
                speechKey = null;
                setSpeakingUI(false);
                speechBtn = null;
              }
            });
        }, 80); // jeda singkat setelah cancel() agar Chrome tidak menjatuhkan ucapan baru
      }

      function stopSpeak() {
        speechToken++;
        speechKey = null;
        if (synth) { try { synth.cancel(); } catch (e) {} }
        if (speechAudio) {
          try { speechAudio.pause(); speechAudio.removeAttribute('src'); speechAudio.load(); } catch (e) {}
          speechAudio = null;
        }
        setSpeakingUI(false);
        speechBtn = null;
      }

      const sfx = {
        click: () => playTone(520, 0.08, 'triangle', 0.1),
        open: () => { playTone(440, 0.1, 'sine', 0.1, 0); playTone(620, 0.12, 'sine', 0.1, 0.07); },
        success: () => {
          playTone(523.25, 0.12, 'triangle', 0.13, 0);
          playTone(659.25, 0.14, 'triangle', 0.13, 0.09);
          playTone(783.99, 0.2, 'triangle', 0.13, 0.18);
        },
        error: () => {
          playTone(260, 0.14, 'sawtooth', 0.08, 0);
          playTone(210, 0.18, 'sawtooth', 0.08, 0.12);
        },
        fanfare: () => {
          [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => playTone(f, 0.22, 'triangle', 0.13, i * 0.11));
        }
      };

      /* =================================================================
         2. ASET VEKTOR SVG
         ================================================================= */
      const UI_SVG = {
        soundOn: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.8a9 9 0 0 1 0 12.4"/></svg>',
        soundOff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
        checkCircle: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" fill="#16a34a"/><path d="M8 12.5l2.8 2.8L16.5 9.5" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        crossCircle: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" fill="#dc2626"/><path d="M9 9l6 6M15 9l-6 6" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>',
        hintBulb: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#b45309" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>',
        trophy: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>',
        arrowRight: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg>',
        star: (filled) => `<svg width="40" height="40" viewBox="0 0 24 24" fill="${filled ? '#facc15' : '#e5e7eb'}" stroke="${filled ? '#ca8a04' : '#cbd5e1'}" stroke-width="1.6" stroke-linejoin="round"><polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/></svg>`
      };

      const ORGAN_VECTORS_INNER = {
        mouth: '<path d="M6 18 Q12 8 28 10 Q34 14 34 24 L30 24 Q24 28 12 28 Q6 28 6 22 Q16 21 24 19 Q26 14 20 13 Q14 12 6 18 Z" fill="#fb923c" stroke="#9a3412" stroke-width="2"/><path d="M12 21 Q20 18 26 21 Q26 25 18 25 Q12 25 12 21 Z" fill="#fb7185"/>',
        esophagus: '<path d="M16 4 Q20 18 19 36 L25 36 Q26 18 22 4 Z" fill="#fb923c" stroke="#9a3412" stroke-width="2"/>',
        stomach: '<path d="M14 9 C24 6 35 14 33 26 C31 34 20 36 12 30 C10 27 12 23 16 22 C11 19 10 13 14 9 Z" fill="#f472b6" stroke="#9d174d" stroke-width="2"/>',
        liver: '<path d="M5 24 C4 13 13 8 25 10 C31 11 36 13 36 16 C30 21 22 26 13 29 C8 30 5 28 5 24 Z" fill="#e11d48" stroke="#881337" stroke-width="2"/>',
        gallbladder: '<path d="M24 14 L32 10 L33 26" fill="none" stroke="#15803d" stroke-width="2.4" stroke-linecap="round"/><ellipse cx="17" cy="21" rx="8" ry="6" fill="#22c55e" stroke="#14532d" stroke-width="2"/>',
        pancreas: '<path d="M6 22 Q14 14 34 16 Q37 18 34 23 Q24 28 9 27 Q5 26 6 22 Z" fill="#facc15" stroke="#a16207" stroke-width="2"/>',
        smallIntestine: '<path d="M12 10 C6 12 8 18 20 18 C32 18 34 24 20 24 C8 24 8 31 24 31" fill="none" stroke="#f43f5e" stroke-width="6.5" stroke-linecap="round"/>',
        appendix: '<path d="M16 10 Q18 22 26 30 Q27 33 22 32 Q14 24 12 12 Z" fill="#f97316" stroke="#9a3412" stroke-width="2"/>',
        largeIntestine: '<path d="M10 32 L10 12 Q10 8 15 10 Q20 12 26 10 Q31 8 31 13 L30 28 Q29 33 21 35" fill="none" stroke="#22c55e" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 31 L10 12 Q10 8 15 10 Q20 12 26 10 Q31 8 31 13 L30 28 Q29 33 21 35" fill="none" stroke="#fde047" stroke-width="1.8" stroke-linecap="round"/>',
        rectum: '<path d="M14 8 Q12 20 16 32 L24 32 Q28 20 26 8 Z" fill="#22c55e" stroke="#14532d" stroke-width="2"/>',
        anus: '<path d="M14 12 L17 28 Q20 31 23 28 L26 12 Z" fill="#16a34a" stroke="#14532d" stroke-width="2"/>'
      };

      function getOrganSVG(id, size = 24) {
        return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${ORGAN_VECTORS_INNER[id] || ''}</svg>`;
      }

      const FOOD_VECTORS_INNER = {"apple": "<ellipse cx=\"50\" cy=\"95\" rx=\"26\" ry=\"3.6\" fill=\"#6b2a3f\" opacity=\".15\"/><path d=\"M50 28 C40 18 14 22 11 50 C8 78 28 96 41 93 C46 92 48 90 50 90 C52 90 54 92 59 93 C72 96 92 78 89 50 C86 22 60 18 50 28Z\" fill=\"#ef4444\" stroke=\"#991b1b\" stroke-width=\"2.6\" stroke-linejoin=\"round\"/><path d=\"M22 44 C24 34 31 29 38 30\" fill=\"none\" stroke=\"#fff\" stroke-width=\"4\" stroke-linecap=\"round\" opacity=\".6\"/><path d=\"M50 28 Q48 16 53 8\" fill=\"none\" stroke=\"#78350f\" stroke-width=\"4\" stroke-linecap=\"round\"/><path d=\"M53 15 C59 3 74 3 80 9 C75 21 61 24 53 15Z\" fill=\"#4ade80\" stroke=\"#166534\" stroke-width=\"1.8\" stroke-linejoin=\"round\"/><circle cx=\"38\" cy=\"56\" r=\"4.6\" fill=\"#1f2937\"/><circle cx=\"36.6\" cy=\"54.4\" r=\"1.5\" fill=\"#fff\"/><circle cx=\"62\" cy=\"56\" r=\"4.6\" fill=\"#1f2937\"/><circle cx=\"60.6\" cy=\"54.4\" r=\"1.5\" fill=\"#fff\"/><ellipse cx=\"28\" cy=\"65\" rx=\"5.6\" ry=\"3.4\" fill=\"#fda4af\" opacity=\".85\"/><ellipse cx=\"72\" cy=\"65\" rx=\"5.6\" ry=\"3.4\" fill=\"#fda4af\" opacity=\".85\"/><path d=\"M43.5 66 Q50.0 75 56.5 66 Z\" fill=\"#7f1d1d\" stroke=\"#7f1d1d\" stroke-width=\"1.6\" stroke-linejoin=\"round\"/>", "chicken": "<g transform=\"translate(-5 -9) scale(1.12)\"><ellipse cx=\"52\" cy=\"95\" rx=\"30\" ry=\"3.4\" fill=\"#6b2a3f\" opacity=\".15\"/><path d=\"M38 62 L22 80\" fill=\"none\" stroke=\"#c9a171\" stroke-width=\"12\" stroke-linecap=\"round\"/><path d=\"M38 62 L22 80\" fill=\"none\" stroke=\"#fff7ed\" stroke-width=\"8\" stroke-linecap=\"round\"/><circle cx=\"15\" cy=\"83\" r=\"6.5\" fill=\"#fff7ed\" stroke=\"#c9a171\" stroke-width=\"2\"/><circle cx=\"24\" cy=\"91\" r=\"6.5\" fill=\"#fff7ed\" stroke=\"#c9a171\" stroke-width=\"2\"/><path d=\"M30 62 C10 44 16 12 48 10 C80 8 94 34 80 54 C72 66 54 70 44 66 C40 64 34 66 30 62Z\" fill=\"#d08a3c\" stroke=\"#8a4b14\" stroke-width=\"2.6\" stroke-linejoin=\"round\"/><path d=\"M26 28 C32 19 46 15 58 16\" fill=\"none\" stroke=\"#f6c177\" stroke-width=\"5\" stroke-linecap=\"round\"/><circle cx=\"74\" cy=\"26\" r=\"2\" fill=\"#f6c177\"/><circle cx=\"80\" cy=\"36\" r=\"1.6\" fill=\"#f6c177\"/><circle cx=\"44\" cy=\"36\" r=\"4.6\" fill=\"#1f2937\"/><circle cx=\"42.6\" cy=\"34.4\" r=\"1.5\" fill=\"#fff\"/><circle cx=\"64\" cy=\"36\" r=\"4.6\" fill=\"#1f2937\"/><circle cx=\"62.6\" cy=\"34.4\" r=\"1.5\" fill=\"#fff\"/><ellipse cx=\"34\" cy=\"45\" rx=\"5.6\" ry=\"3.4\" fill=\"#fda4af\" opacity=\".85\"/><ellipse cx=\"74\" cy=\"45\" rx=\"5.6\" ry=\"3.4\" fill=\"#fda4af\" opacity=\".85\"/><path d=\"M47.5 46 Q54.0 55 60.5 46 Z\" fill=\"#7f1d1d\" stroke=\"#7f1d1d\" stroke-width=\"1.6\" stroke-linejoin=\"round\"/></g>", "bread": "<ellipse cx=\"50\" cy=\"95\" rx=\"30\" ry=\"3.4\" fill=\"#6b2a3f\" opacity=\".15\"/><path d=\"M20 46 C6 42 4 20 20 16 C26 6 74 6 80 16 C96 20 94 42 80 46 L80 84 Q80 92 72 92 L28 92 Q20 92 20 84Z\" fill=\"#f2b45a\" stroke=\"#a8641c\" stroke-width=\"2.6\" stroke-linejoin=\"round\"/><path d=\"M28 46 C16 42 15 27 27 24 C32 16 68 16 73 24 C85 27 84 42 72 46 L72 82 Q72 85 69 85 L31 85 Q28 85 28 82Z\" fill=\"#fde7b0\"/><circle cx=\"36\" cy=\"32\" r=\"1.8\" fill=\"#e5b46a\"/><circle cx=\"52\" cy=\"28\" r=\"1.8\" fill=\"#e5b46a\"/><circle cx=\"66\" cy=\"34\" r=\"1.8\" fill=\"#e5b46a\"/><circle cx=\"40\" cy=\"58\" r=\"4.6\" fill=\"#1f2937\"/><circle cx=\"38.6\" cy=\"56.4\" r=\"1.5\" fill=\"#fff\"/><circle cx=\"60\" cy=\"58\" r=\"4.6\" fill=\"#1f2937\"/><circle cx=\"58.6\" cy=\"56.4\" r=\"1.5\" fill=\"#fff\"/><ellipse cx=\"30\" cy=\"66\" rx=\"5.6\" ry=\"3.4\" fill=\"#fda4af\" opacity=\".85\"/><ellipse cx=\"70\" cy=\"66\" rx=\"5.6\" ry=\"3.4\" fill=\"#fda4af\" opacity=\".85\"/><path d=\"M43.5 67 Q50.0 76 56.5 67 Z\" fill=\"#7f1d1d\" stroke=\"#7f1d1d\" stroke-width=\"1.6\" stroke-linejoin=\"round\"/>"};

      function getFoodSVG(key, size = 46) {
        return `<svg width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${FOOD_VECTORS_INNER[key] || ''}</svg>`;
      }

      function getMascotSVG(mood = 'happy') {
        let mouthPath = 'M78,108 Q100,128 122,108';
        let cheeksOpacity = '0.65';
        if (mood === 'excited') mouthPath = 'M76,105 Q100,136 124,105 Z';
        else if (mood === 'encourage') mouthPath = 'M82,114 Q100,122 118,114';
        else if (mood === 'study') { mouthPath = 'M84,118 Q100,110 116,118'; cheeksOpacity = '0.35'; }

        return `
          <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" class="mascot-float" aria-label="Maskot Si Apel Segar">
            <ellipse cx="100" cy="184" rx="46" ry="9" fill="rgba(107,42,63,0.14)" />
            <path d="M48,115 Q26,122 30,136" fill="none" stroke="#8f3a55" stroke-width="7" stroke-linecap="round" />
            <g class="mascot-arm-wave">
              <path d="M150,114 Q174,98 168,76" fill="none" stroke="#8f3a55" stroke-width="7" stroke-linecap="round" />
              <circle cx="168" cy="74" r="6" fill="#8f3a55" />
            </g>
            <path d="M82,162 L82,178 M118,162 L118,178" stroke="#8f3a55" stroke-width="7" stroke-linecap="round" />
            <path d="M100,52 C126,38 158,58 156,104 C154,148 128,168 100,164 C72,168 46,148 44,104 C42,58 74,38 100,52 Z"
                  fill="#e11d48" stroke="#9f1239" stroke-width="4" />
            <ellipse cx="70" cy="80" rx="10" ry="18" transform="rotate(-22 70 80)" fill="rgba(255,255,255,0.32)" />
            <path d="M100,52 Q102,32 110,24" fill="none" stroke="#78350f" stroke-width="6" stroke-linecap="round" />
            <path d="M104,36 C122,22 142,32 134,48 C122,52 108,46 104,36 Z" fill="#22c55e" stroke="#15803d" stroke-width="3" />
            <g class="mascot-eye"><circle cx="80" cy="94" r="7.5" fill="#3d212b" /><circle cx="77.5" cy="91.5" r="2.5" fill="#ffffff" /></g>
            <g class="mascot-eye"><circle cx="120" cy="94" r="7.5" fill="#3d212b" /><circle cx="117.5" cy="91.5" r="2.5" fill="#ffffff" /></g>
            <ellipse cx="64" cy="106" rx="8" ry="5" fill="#fda4af" opacity="${cheeksOpacity}" />
            <ellipse cx="136" cy="106" rx="8" ry="5" fill="#fda4af" opacity="${cheeksOpacity}" />
            <path d="${mouthPath}" fill="${mood === 'excited' ? '#881337' : 'none'}" stroke="#3d212b" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        `;
      }

      /* ---- Gambar tubuh anak (dipakai di peta Tahap 1 dan papan Susun Organ) ---- */
      function getBodyArt(mode) {
        const ribs = [186, 204, 222, 240].map(y =>
          `<path d="M198,${y - 4} C172,${y - 8} 140,${y} 118,${y + 26}"/>` +
          `<path d="M208,${y - 4} C234,${y - 8} 266,${y} 288,${y + 26}"/>`
        ).join('');

        return `
          <defs>
            <linearGradient id="skin-${mode}" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#f7cdb6"/>
              <stop offset="0.45" stop-color="#ffeadd"/>
              <stop offset="1" stop-color="#f3c0a5"/>
            </linearGradient>
            <radialGradient id="cavity-${mode}" cx="50%" cy="38%" r="70%">
              <stop offset="0" stop-color="#fffaf8"/>
              <stop offset="0.7" stop-color="#fde8ea"/>
              <stop offset="1" stop-color="#f6cbd3"/>
            </radialGradient>
            <linearGradient id="hair-${mode}" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#7a4a36"/>
              <stop offset="1" stop-color="#46271c"/>
            </linearGradient>
          </defs>

          <ellipse cx="200" cy="553" rx="134" ry="6" fill="rgba(90,29,53,0.15)"/>

          <path fill="url(#skin-${mode})" stroke="#c28a74" stroke-width="2.6" stroke-linejoin="round"
            d="M224,94 C226,110 234,116 250,121 C300,134 336,152 350,190 C358,236 366,310 372,372
               C373,384 366,392 354,392 C342,393 334,388 332,378 C328,330 322,282 316,250
               C312,296 308,336 304,368 Q298,426 312,508 L318,548 L82,548 L88,508 Q102,426 96,368
               C92,336 88,296 84,250 C78,282 72,330 68,378 C66,388 58,393 46,392
               C34,392 27,384 28,372 C34,310 42,236 50,190 C64,152 100,134 150,121
               C162,116 164,110 164,96 Q148,98 139,86 C135,81 134,77 137,75
               C141,74 142,72 140,70 C134,69 131,67 132,64 C132,62 135,61 135,59
               C131,58 126,56 122,53 C122,50 128,46 132,42 C135,39 136,36 137,32
               C137,18 160,6 190,6 C220,6 242,18 245,40 C247,57 239,69 224,76 Z"/>

          <path d="M164,124 Q132,128 110,144 M232,125 Q262,128 288,145" fill="none" stroke="#e5b49c" stroke-width="2.2" stroke-linecap="round"/>

          <path d="M114,174 Q200,158 286,174 L292,448 Q264,536 200,536 Q136,536 108,448 Z"
            fill="url(#cavity-${mode})" stroke="#e4aeb9" stroke-width="2"/>
          <g fill="none" stroke="#efc4cc" stroke-width="2.6" stroke-linecap="round" opacity="0.75">${ribs}</g>

          <path d="M138,30 C136,14 160,4 190,5 C222,5 244,18 245,42 C246,58 240,68 226,76
                   C226,60 222,46 214,36 C204,26 190,22 176,20 C160,18 146,22 138,30 Z"
            fill="url(#hair-${mode})"/>
          <path d="M214,40 C224,36 229,50 223,58 C220,62 215,60 214,56" fill="#f7cdb6" stroke="#c28a74" stroke-width="1.8" stroke-linecap="round"/>
          <ellipse cx="154" cy="28" rx="3.4" ry="4.3" fill="#2e1a23"/>
          <circle cx="153" cy="26.4" r="1.3" fill="#ffffff"/>
          <ellipse cx="146" cy="40" rx="5" ry="2.8" fill="#f9a8b8" opacity="0.5"/>
        `;
      }

      document.getElementById('exploreBody').innerHTML = getBodyArt('explore');
      document.getElementById('gameBody').innerHTML = getBodyArt('game');

      /* =================================================================
         3. STATE TERPUSAT & PENYIMPANAN LOCALSTORAGE (PRD FITUR E)
         ================================================================= */
      const STORAGE_KEY = 'pencernaan_progress_v3';
      const defaultState = {
        studiedOrgans: [],
        simChecked: [],
        gameLevelsDone: [],
        gameLevelsV: 2,
        detectiveSolved: [],
        quizBestPct: 0,
        quizCompleted: false,
        points: 0,
        badges: [],
        studentName: ''
      };

      let appState = loadState();

      function loadState() {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (!raw) return JSON.parse(JSON.stringify(defaultState));
          const parsed = JSON.parse(raw);
          const merged = { ...defaultState, ...parsed };
          // Migrasi: Level 2 lama (Tebak Fungsi) dihapus, Level 3 lama (Urutan) menjadi Level 2.
          if (parsed.gameLevelsV !== 2) {
            const old = Array.isArray(parsed.gameLevelsDone) ? parsed.gameLevelsDone : [];
            merged.gameLevelsDone = [...new Set(old.filter(l => l === 1 || l === 3).map(l => (l === 3 ? 2 : l)))];
            merged.gameLevelsV = 2;
          }
          return merged;
        } catch (e) {
          return JSON.parse(JSON.stringify(defaultState));
        }
      }

      function saveState() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(appState)); } catch (e) {}
        updateGlobalHUD();
      }

      function showToast(title, subtitle) {
        const container = document.getElementById('toastContainer');
        const el = document.createElement('div');
        el.className = 'toast-item';
        el.innerHTML = `
          <div style="width:36px;height:36px;border-radius:50%;background:var(--warning-bg);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="#f59e0b" stroke="#b45309" stroke-width="1.8"><polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/></svg>
          </div>
          <div>
            <div style="font-weight:900;font-size:0.9rem;color:var(--primary-darker);">${title}</div>
            <div style="font-weight:700;font-size:0.8rem;color:var(--text-muted);">${subtitle}</div>
          </div>
        `;
        container.appendChild(el);
        setTimeout(() => el.remove(), 3600);
      }

      function addPoints(amount, reason) {
        appState.points += amount;
        saveState();
        if (reason) showToast(`+${amount} Poin!`, reason);
      }

      const BADGES_META = [
        { id: 'explorer', name: 'Penjelajah Anatomi', desc: 'Pelajari semua 11 organ pencernaan', check: () => appState.studiedOrgans.length >= 11 },
        { id: 'simulator', name: 'Ahli Simulasi', desc: 'Jawab minimal 4 cek pemahaman simulasi', check: () => appState.simChecked.length >= 4 },
        { id: 'architect', name: 'Arsitek Tubuh', desc: 'Selesaikan semua 2 level Susun Organ', check: () => appState.gameLevelsDone.length >= 2 },
        { id: 'detective', name: 'Detektif Pencernaan', desc: 'Pecahkan semua 4 Misi Detektif', check: () => appState.detectiveSolved.length >= 4 },
        { id: 'quizmaster', name: 'Master Kuis IPAS', desc: 'Raih skor Kuis Refleksi minimal 80%', check: () => appState.quizBestPct >= 80 }
      ];

      function checkAndAwardBadges() {
        let earnedNew = false;
        BADGES_META.forEach(b => {
          if (!appState.badges.includes(b.id) && b.check()) {
            appState.badges.push(b.id);
            appState.points += 30;
            earnedNew = true;
            sfx.fanfare();
            showToast(`Lencana Baru: ${b.name}!`, '+30 Poin Bonus Pencapaian');
          }
        });
        if (earnedNew) saveState();
      }

      function updateGlobalHUD() {
        document.getElementById('navPoints').textContent = `${appState.points} Poin`;
        document.getElementById('tab-explore').classList.toggle('completed-stage', appState.studiedOrgans.length >= 11);
        document.getElementById('tab-game').classList.toggle('completed-stage', appState.gameLevelsDone.length >= 2);
        document.getElementById('tab-detective').classList.toggle('completed-stage', appState.detectiveSolved.length >= 4);
        document.getElementById('tab-quiz').classList.toggle('completed-stage', appState.quizCompleted);
      }

      /* =================================================================
         4. DATA 11 ORGAN, SIMULASI 7 TAHAP & MAKANAN
         ================================================================= */
      const ORGANS = [
        {
          id: 'mouth', name: 'Rongga Mulut', category: 'Saluran Pencernaan',
          clue: 'Tempat pertama makanan dikunyah gigi & dibasahi air liur',
          fungsi: 'Tempat pertama makanan masuk dan dihaluskan agar mudah ditelan.',
          proses: 'Gigi mengunyah makanan (mekanis), lalu air liur membasahi dan mulai mencernanya (kimiawi).',
          enzim: 'Enzim Amilase di air liur: mengubah nasi atau roti (karbohidrat) jadi terasa manis.',
          tips: 'Kunyah makanan pelan-pelan sampai halus supaya lambung tidak bekerja terlalu keras!'
        },
        {
          id: 'esophagus', name: 'Kerongkongan', category: 'Saluran Pencernaan',
          clue: 'Saluran yang mendorong makanan turun dengan gerak peristaltik',
          fungsi: 'Saluran penghubung dari mulut menuju lambung.',
          proses: 'Otot kerongkongan meremas dan mendorong makanan turun. Gerakan ini disebut gerak peristaltik.',
          enzim: 'Tidak ada enzim, hanya ada lendir tipis agar makanan licin saat turun.',
          tips: 'Makanlah sambil duduk dan jangan terburu-buru supaya tidak tersedak.'
        },
        {
          id: 'stomach', name: 'Lambung', category: 'Saluran Pencernaan',
          clue: 'Mengaduk makanan jadi bubur & membunuh kuman dengan asam',
          fungsi: 'Mengaduk makanan menjadi bubur halus dan membunuh kuman.',
          proses: 'Otot lambung meremas makanan (mekanis) sambil mencampurnya dengan cairan asam & enzim (kimiawi).',
          enzim: 'Asam lambung (membunuh kuman) dan enzim Pepsin (memecah protein seperti ayam dan telur).',
          tips: 'Jangan sering telat makan agar asam lambung tidak membuat perut terasa perih!'
        },
        {
          id: 'liver', name: 'Hati', category: 'Organ Pelengkap',
          clue: 'Membuat cairan empedu untuk memecah lemak & menyaring racun',
          fungsi: 'Membuat cairan empedu untuk mengolah lemak dan menyaring zat racun.',
          proses: 'Makanan tidak masuk ke hati, tetapi hati mengirim cairan empedu untuk membantu usus halus.',
          enzim: 'Cairan empedu: memecah lemak agar lebih mudah dicerna tubuh.',
          tips: 'Kurangi jajanan terlalu berminyak dan rajin minum air putih agar hati tetap sehat.'
        },
        {
          id: 'gallbladder', name: 'Kantong Empedu', category: 'Organ Pelengkap',
          clue: 'Menyimpan cairan empedu dari hati sebelum dialirkan',
          fungsi: 'Menyimpan cairan empedu yang dibuat oleh hati.',
          proses: 'Saat kita makan makanan berlemak, kantong ini menyalurkan empedu ke usus halus.',
          enzim: 'Menyimpan cairan empedu untuk membantu memecah lemak.',
          tips: 'Makan makanan bergizi seimbang supaya kantong empedu bekerja dengan baik.'
        },
        {
          id: 'pancreas', name: 'Pankreas', category: 'Organ Pelengkap',
          clue: 'Membuat enzim pencernaan lengkap & mengatur gula darah',
          fungsi: 'Membuat enzim pencernaan lengkap dan membantu mengatur gula darah.',
          proses: 'Mengirimkan cairan enzim ke usus halus supaya makanan tercerna sempurna.',
          enzim: 'Enzim pemecah karbohidrat, protein, dan lemak (Amilase, Tripsin, Lipase).',
          tips: 'Jangan terlalu sering minum minuman terlalu manis agar pankreas tidak kelelahan.'
        },
        {
          id: 'smallIntestine', name: 'Usus Halus', category: 'Saluran Pencernaan',
          clue: 'Tempat utama menyerap sari-sari makanan ke dalam darah',
          fungsi: 'Tempat utama menyerap sari-sari makanan untuk diedarkan ke seluruh tubuh.',
          proses: 'Sari makanan diserap dinding usus yang berjonjot halus, lalu dibawa oleh darah.',
          enzim: 'Dibantu enzim dari pankreas, cairan empedu, dan enzim usus halus sendiri.',
          tips: 'Panjang usus halus sekitar 6 meter! Makan buah dan sayur bikin penyerapan gizi maksimal.'
        },
        {
          id: 'appendix', name: 'Usus Buntu', category: 'Organ Pelengkap',
          clue: 'Kantong kecil di pangkal usus besar tempat bakteri baik',
          fungsi: 'Kantong kecil di pangkal usus besar yang menjadi tempat tinggal bakteri baik.',
          proses: 'Makanan tidak lewat sini, tetapi bakteri baiknya membantu menjaga kesehatan perut.',
          enzim: 'Menyimpan cadangan bakteri baik untuk tubuh.',
          tips: 'Rajin makan serat dan minum air putih agar saluran usus tetap bersih dan lancar.'
        },
        {
          id: 'largeIntestine', name: 'Usus Besar', category: 'Saluran Pencernaan',
          clue: 'Menyerap air dari sisa makanan & membentuk kotoran (feses)',
          fungsi: 'Menyerap air dari sisa makanan dan membentuk kotoran (feses).',
          proses: 'Air diserap kembali oleh tubuh, lalu bakteri baik membantu membusukkan sisa makanan.',
          enzim: 'Bakteri baik (E. coli) membantu pembusukan sisa makanan dan menghasilkan Vitamin K.',
          tips: 'Minum cukup air dan makan sayur supaya buang air besar lancar dan tidak sembelit!'
        },
        {
          id: 'rectum', name: 'Rektum', category: 'Saluran Pencernaan',
          clue: 'Menampung sementara feses dan memberi sinyal mulas',
          fungsi: 'Menampung sementara kotoran (feses) sebelum dibuang.',
          proses: 'Saat sudah penuh, rektum memberi sinyal mulas agar kita segera ke toilet.',
          enzim: 'Tidak ada enzim, hanya tempat penampungan sementara.',
          tips: 'Kalau perut sudah terasa mulas, jangan ditahan-tahan ya!'
        },
        {
          id: 'anus', name: 'Anus', category: 'Saluran Pencernaan',
          clue: 'Pintu keluar terakhir sisa pencernaan dari tubuh',
          fungsi: 'Pintu keluar terakhir untuk membuang sisa makanan (feses) dari tubuh.',
          proses: 'Otot di sekitar anus membuka saat kita buang air besar.',
          enzim: 'Tidak ada enzim pencernaan.',
          tips: 'Selalu cuci tangan pakai sabun setelah dari toilet agar kuman tidak masuk lagi!'
        }
      ];

      // PRD Fitur A: 7 Tahap Simulasi Proses Pencernaan + Pertanyaan Pemahaman
      const SIM_STAGES = [
        {
          id: 'mouth', t: 0.03, maxT: 0.07, short: '1. Mulut', title: '1. Rongga Mulut',
          tags: ['Mekanis', 'Kimiawi'],
          desc: 'Gigi mengunyah makanan menjadi potongan kecil (mekanis), sementara air liur mengandung enzim Amilase mulai memecah karbohidrat (kimiawi).',
          q: 'Cek Pemahaman: Apa peran air liur di dalam mulut?',
          opts: ['Membunuh semua kuman', 'Membasahi & mencerna karbohidrat', 'Menyerap air sisa makanan'],
          ans: 1,
          fb: 'Tepat! Air liur membasahi makanan dan enzim Amilase mulai mencerna karbohidrat.'
        },
        {
          id: 'esophagus', t: 0.14, maxT: 0.22, short: '2. Kerongkongan', title: '2. Kerongkongan',
          tags: ['Mekanis (Peristaltik)'],
          desc: 'Otot dinding kerongkongan meremas dan mendorong makanan secara bergelombang menuju lambung. Gerakan ini disebut gerak peristaltik.',
          q: 'Cek Pemahaman: Gerakan meremas yang mendorong makanan di kerongkongan disebut...',
          opts: ['Gerak peristaltik', 'Gerak refleks', 'Gerak menyerap'],
          ans: 0,
          fb: 'Benar! Gerak peristaltik memastikan makanan bisa turun ke lambung dengan lancar.'
        },
        {
          id: 'stomach', t: 0.28, maxT: 0.35, short: '3. Lambung', title: '3. Lambung',
          tags: ['Mekanis', 'Kimiawi'],
          desc: 'Otot lambung mengaduk makanan jadi bubur halus (mekanis). Asam lambung membunuh kuman dan enzim Pepsin memecah protein (kimiawi).',
          q: 'Cek Pemahaman: Apa fungsi cairan asam lambung?',
          opts: ['Menyerap sari makanan', 'Membunuh kuman yang masuk bersama makanan', 'Membentuk feses'],
          ans: 1,
          fb: 'Hebat! Asam lambung melindungi tubuh dengan membunuh kuman pada makanan.'
        },
        {
          id: 'smallIntestine', t: 0.48, maxT: 0.59, short: '4. Usus Halus', title: '4. Usus Halus',
          tags: ['Kimiawi', 'Penyerapan Gizi'],
          desc: 'Dengan bantuan enzim pankreas dan empedu dari hati, makanan dicerna tuntas lalu sari-sari gizinya diserap oleh jonjot usus masuk ke darah.',
          q: 'Cek Pemahaman: Proses utama yang terjadi di usus halus adalah...',
          opts: ['Penyerapan sari-sari makanan', 'Pengunyahan makanan', 'Penyimpanan kotoran sementara'],
          ans: 0,
          fb: 'Betul sekali! Usus halus menyerap zat gizi agar bisa diedarkan darah ke seluruh tubuh.'
        },
        {
          id: 'largeIntestine', t: 0.74, maxT: 0.89, short: '5. Usus Besar', title: '5. Usus Besar',
          tags: ['Penyerapan Air', 'Pembusukan'],
          desc: 'Sisa makanan yang tidak tercerna masuk ke usus besar. Air diserap kembali oleh tubuh, dan bakteri baik membantu membusukkan sisa menjadi feses.',
          q: 'Cek Pemahaman: Apa yang diserap kembali oleh usus besar?',
          opts: ['Protein dan lemak', 'Air dari sisa makanan', 'Enzim amilase'],
          ans: 1,
          fb: 'Tepat! Usus besar menyerap air agar tubuh tidak kekurangan cairan.'
        },
        {
          id: 'rectum', t: 0.93, maxT: 0.96, short: '6. Rektum', title: '6. Rektum',
          tags: ['Penyimpanan Sementara'],
          desc: 'Feses yang sudah terbentuk ditampung sementara di rektum. Ketika penuh, saraf memberi sinyal mulas agar kita segera buang air besar.',
          q: 'Cek Pemahaman: Mengapa kita tidak boleh sering menahan mulas?',
          opts: ['Feses bisa mengeras dan menyebabkan sembelit', 'Makanan kembali ke mulut', 'Lambung jadi kosong'],
          ans: 0,
          fb: 'Benar! Menahan BAB membuat air terus terserap sehingga feses mengeras (sembelit).'
        },
        {
          id: 'anus', t: 0.99, maxT: 1.01, short: '7. Anus', title: '7. Anus',
          tags: ['Pengeluaran'],
          desc: 'Anus adalah pintu keluar terakhir. Otot anus membuka saat buang air besar agar sisa pencernaan keluar dari tubuh dengan bersih.',
          q: 'Cek Pemahaman: Kebiasaan wajib setelah buang air besar di toilet adalah...',
          opts: ['Langsung makan', 'Mencuci tangan pakai sabun', 'Berlari kencang'],
          ans: 1,
          fb: 'Mantap! Cuci tangan pakai sabun mencegah kuman masuk kembali ke tubuh.'
        }
      ];

      const FOOD_DATA = {
        apple: { text: '<strong>Si Apel Segar (Serat &amp; Vitamin):</strong> Vitamin dariku diserap di <strong>Usus Halus</strong> agar tubuhmu kuat, sedangkan seratku membantu <strong>Usus Besar</strong> supaya buang air besarmu lancar!' },
        bread: { text: '<strong>Si Roti Gandum (Karbohidrat):</strong> Sejak di <strong>Mulut</strong> aku sudah dicerna air liur! Di <strong>Usus Halus</strong>, aku diubah menjadi energi supaya kamu semangat belajar dan bermain.' },
        chicken: { text: '<strong>Si Ayam Panggang (Protein):</strong> Di <strong>Lambung</strong> aku mulai dipecah oleh enzim Pepsin, lalu diserap di <strong>Usus Halus</strong> untuk membantu pertumbuhan dan menguatkan ototmu!' }
      };

      // Inisialisasi Maskot & Ikon Makanan
      document.getElementById('coverMascotContainer').innerHTML = getMascotSVG('happy');
      document.getElementById('certMascot').innerHTML = getMascotSVG('excited');
      document.getElementById('foodArtApple').innerHTML = getFoodSVG('apple', 44);
      document.getElementById('foodArtBread').innerHTML = getFoodSVG('bread', 44);
      document.getElementById('foodArtChicken').innerHTML = getFoodSVG('chicken', 44);

      /* =================================================================
         5. NAVIGASI ANTAR TAMPILAN
         ================================================================= */
      const views = document.querySelectorAll('.view');
      const stageNavWrapper = document.getElementById('stageNavWrapper');
      const stageTabs = document.querySelectorAll('.stage-tab');

      function switchView(viewId) {
        sfx.click();
        stopSpeak();
        views.forEach(v => v.classList.remove('active'));
        const target = document.getElementById(viewId);
        if (target) target.classList.add('active');

        if (viewId === 'view-cover') {
          stageNavWrapper.classList.remove('visible');
        } else {
          stageNavWrapper.classList.add('visible');
          stageTabs.forEach(tab => tab.classList.toggle('active', tab.dataset.target === viewId));
        }

        if (viewId === 'view-recap') renderRecapView();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      document.getElementById('btnStartAdventure').addEventListener('click', () => switchView('view-explore'));
      document.getElementById('btnCoverSpeak').addEventListener('click', (e) => {
        speakText('Halo, aku Si Apel Segar! Yuk ikuti petualangan lengkap menjelajahi sistem pencernaan manusia, menyusun organ bertingkat, memecahkan misi detektif, dan mengerjakan kuis refleksi.', e.currentTarget);
      });
      document.getElementById('btnSpeechStop').addEventListener('click', stopSpeak);
      document.getElementById('btnBackCover').addEventListener('click', () => switchView('view-cover'));
      document.getElementById('btnGoToStage2').addEventListener('click', () => switchView('view-game'));
      document.getElementById('btnGoToStage3').addEventListener('click', () => switchView('view-detective'));
      document.getElementById('btnSeqToDetective').addEventListener('click', () => switchView('view-detective'));
      document.getElementById('btnDetectiveToQuiz').addEventListener('click', () => switchView('view-quiz'));
      document.getElementById('btnOpenRecap').addEventListener('click', () => switchView('view-recap'));
      document.getElementById('btnQuizToRecap').addEventListener('click', () => switchView('view-recap'));
      document.getElementById('btnRecapBackExplore').addEventListener('click', () => switchView('view-explore'));

      stageTabs.forEach(tab => tab.addEventListener('click', () => switchView(tab.dataset.target)));

      const btnMuteToggle = document.getElementById('btnMuteToggle');
      const muteIcon = document.getElementById('muteIcon');
      const muteLabel = document.getElementById('muteLabel');
      btnMuteToggle.addEventListener('click', () => {
        isMuted = !isMuted;
        if (isMuted) stopSpeak();
        btnMuteToggle.setAttribute('aria-pressed', String(isMuted));
        muteIcon.innerHTML = isMuted ? UI_SVG.soundOff : UI_SVG.soundOn;
        muteLabel.textContent = isMuted ? 'Senyap' : 'Suara';
        if (!isMuted) sfx.click();
      });

      /* =================================================================
         6. TAHAP 1: JELAJAH 11 ORGAN, MODAL & SIMULASI PROSES
         ================================================================= */
      let currentModalIndex = 0;
      const organChipsContainer = document.getElementById('organChipsContainer');
      const progressText = document.getElementById('progressText');
      const progressFill = document.getElementById('progressFill');
      const celebrationBanner = document.getElementById('celebrationBanner');

      function renderProgressUI() {
        const studiedSet = new Set(appState.studiedOrgans);
        const count = studiedSet.size;
        const total = ORGANS.length;
        progressText.textContent = `${count} / ${total} Organ`;
        progressFill.style.width = `${(count / total) * 100}%`;

        organChipsContainer.innerHTML = '';
        ORGANS.forEach((organ, idx) => {
          const isDone = studiedSet.has(organ.id);
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = `organ-chip ${isDone ? 'studied' : ''}`;
          chip.innerHTML = `<span class="v-icon">${isDone ? UI_SVG.checkCircle : getOrganSVG(organ.id, 18)}</span><span>${organ.name}</span>`;
          chip.addEventListener('click', () => openOrganModal(idx));
          organChipsContainer.appendChild(chip);

          const svgEl = document.querySelector(`#exploreSvg .organ-shape[data-organ="${organ.id}"]`);
          if (svgEl) svgEl.classList.toggle('visited', isDone);
          const lblEl = document.querySelector(`#exploreSvg .map-label[data-organ="${organ.id}"]`);
          if (lblEl) lblEl.classList.toggle('visited', isDone);
        });

        celebrationBanner.classList.toggle('show', count === total);
      }

      const organModal = document.getElementById('organModal');
      function openOrganModal(index) {
        currentModalIndex = (index + ORGANS.length) % ORGANS.length;
        const organ = ORGANS[currentModalIndex];
        const isNew = !appState.studiedOrgans.includes(organ.id);

        if (isNew) {
          appState.studiedOrgans.push(organ.id);
          addPoints(5, `Mempelajari ${organ.name}`);
          checkAndAwardBadges();
        } else {
          sfx.open();
        }
        renderProgressUI();

        document.getElementById('modalOrganIcon').innerHTML = getOrganSVG(organ.id, 40);
        document.getElementById('modalOrganName').textContent = organ.name;
        const catEl = document.getElementById('modalOrganCategory');
        catEl.textContent = organ.category;
        catEl.className = `modal-category ${organ.category === 'Organ Pelengkap' ? 'accessory' : ''}`;
        document.getElementById('modalFungsi').textContent = organ.fungsi;
        document.getElementById('modalProses').textContent = organ.proses;
        document.getElementById('modalEnzim').textContent = organ.enzim;
        document.getElementById('modalTips').textContent = organ.tips;
        document.getElementById('modalIndexLabel').textContent = `${currentModalIndex + 1} / ${ORGANS.length}`;
        organModal.classList.add('open');
      }

      function closeOrganModal() {
        stopSpeak();
        organModal.classList.remove('open');
      }

      document.getElementById('btnCloseModal').addEventListener('click', closeOrganModal);
      organModal.addEventListener('click', (e) => { if (e.target === organModal) closeOrganModal(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && organModal.classList.contains('open')) closeOrganModal(); });
      document.getElementById('btnModalPrev').addEventListener('click', () => openOrganModal(currentModalIndex - 1));
      document.getElementById('btnModalNext').addEventListener('click', () => openOrganModal(currentModalIndex + 1));
      document.getElementById('btnModalSpeak').addEventListener('click', (e) => {
        const o = ORGANS[currentModalIndex];
        speakText(`${o.name}. Fungsi utama: ${o.fungsi} Proses pencernaan: ${o.proses} Tips sehat: ${o.tips}`, e.currentTarget);
      });

      const organTooltip = document.getElementById('organTooltip');
      document.querySelectorAll('#exploreSvg .organ-shape').forEach(el => {
        const organId = el.dataset.organ;
        const idx = ORGANS.findIndex(o => o.id === organId);
        if (idx === -1) return;
        el.addEventListener('click', () => openOrganModal(idx));
        el.addEventListener('mouseenter', () => {
          organTooltip.innerHTML = `<span class="v-icon">${getOrganSVG(organId, 18)}</span><span>${ORGANS[idx].name}</span>`;
          organTooltip.classList.add('show');
        });
        el.addEventListener('mouseleave', () => organTooltip.classList.remove('show'));
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openOrganModal(idx); } });
      });

      // Label nama organ pada peta (klik = buka detail organ)
      const MAP_LABELS = [
        { id: 'mouth',          side: 'L', y: 62,  ax: 134, ay: 64 },
        { id: 'liver',          side: 'L', y: 226, ax: 140, ay: 246 },
        { id: 'gallbladder',    side: 'L', y: 292, ax: 152, ay: 278 },
        { id: 'largeIntestine', side: 'L', y: 362, ax: 139, ay: 362 },
        { id: 'appendix',       side: 'L', y: 476, ax: 146, ay: 472 },
        { id: 'esophagus',      side: 'R', y: 150, ax: 211, ay: 150 },
        { id: 'stomach',        side: 'R', y: 258, ax: 282, ay: 262 },
        { id: 'pancreas',       side: 'R', y: 318, ax: 271, ay: 317 },
        { id: 'smallIntestine', side: 'R', y: 392, ax: 250, ay: 394 },
        { id: 'rectum',         side: 'R', y: 496, ax: 219, ay: 510 },
        { id: 'anus',           side: 'R', y: 536, ax: 212, ay: 544 }
      ];

      const NS = 'http://www.w3.org/2000/svg';
      const mapLabelsLayer = document.getElementById('mapLabels');
      const exploreSvg = document.getElementById('exploreSvg');

      function svgEl(tag, attrs) {
        const el = document.createElementNS(NS, tag);
        Object.keys(attrs || {}).forEach(k => el.setAttribute(k, attrs[k]));
        return el;
      }

      MAP_LABELS.forEach(def => {
        const organ = ORGANS.find(o => o.id === def.id);
        if (!organ) return;
        const idx = ORGANS.indexOf(organ);
        const width = Math.round(organ.name.length * 7.1 + 20);
        const height = 24;
        const edge = def.side === 'L' ? 10 : 388;
        const left = def.side === 'L' ? edge - width : edge;
        const category = organ.category === 'Organ Pelengkap' ? 'pelengkap' : 'saluran';

        const g = svgEl('g', { class: `map-label ${category}`, 'data-organ': def.id, 'aria-hidden': 'true' });
        g.appendChild(svgEl('line', { class: 'leader', x1: def.ax, y1: def.ay, x2: edge, y2: def.y }));
        g.appendChild(svgEl('circle', { class: 'anchor', cx: def.ax, cy: def.ay, r: 3.6 }));
        g.appendChild(svgEl('rect', { class: 'tag-bg', x: left, y: def.y - height / 2, width, height, rx: height / 2 }));
        const text = svgEl('text', { class: 'tag-text', x: left + width / 2, y: def.y });
        text.textContent = organ.name;
        g.appendChild(text);

        const shape = document.querySelector(`#exploreSvg .organ-shape[data-organ="${def.id}"]`);
        g.addEventListener('click', () => openOrganModal(idx));
        g.addEventListener('mouseenter', () => shape && shape.classList.add('hl'));
        g.addEventListener('mouseleave', () => shape && shape.classList.remove('hl'));
        mapLabelsLayer.appendChild(g);
      });

      // Tombol tampil/sembunyi label. Di layar kecil label mati otomatis agar tubuh tetap besar.
      const btnToggleLabels = document.getElementById('btnToggleLabels');
      const smallScreen = window.matchMedia('(max-width: 640px)');
      let labelsOn = !smallScreen.matches;

      function applyLabelState() {
        exploreSvg.setAttribute('viewBox', labelsOn ? '-112 0 608 560' : '0 0 400 560');
        mapLabelsLayer.style.display = labelsOn ? '' : 'none';
        btnToggleLabels.setAttribute('aria-pressed', String(labelsOn));
      }

      btnToggleLabels.addEventListener('click', () => {
        sfx.click();
        labelsOn = !labelsOn;
        applyLabelState();
      });

      if (smallScreen.addEventListener) {
        smallScreen.addEventListener('change', (e) => { labelsOn = !e.matches; applyLabelState(); });
      }
      applyLabelState();

      document.getElementById('btnResetProgress').addEventListener('click', () => {
        sfx.click();
        appState.studiedOrgans = [];
        saveState();
        renderProgressUI();
      });

      // Pemilih Makanan
      const foodDialogue = document.getElementById('foodDialogue');
      
      const foodButtons = document.querySelectorAll('.food-btn');
      function selectFood(foodKey) {
        const data = FOOD_DATA[foodKey];
        if (!data) return;
        foodButtons.forEach(b => b.classList.toggle('active', b.dataset.food === foodKey));
        foodDialogue.innerHTML = data.text;
        selectedFoodKey = foodKey; if (onFoodChange) onFoodChange();
      }
      foodButtons.forEach(btn => btn.addEventListener('click', () => { sfx.click(); selectFood(btn.dataset.food); }));
      selectFood('apple');

      // SIMULASI PROSES PENCERNAAN INTERAKTIF + ANIMASI PARTIKEL
      const journeyPath = document.getElementById('foodJourneyPath');
      const foodParticle = document.getElementById('foodParticle');
      const journeyOrganLabel = document.getElementById('journeyOrganLabel');
      const journeyDot = document.getElementById('journeyDot');
      const simStepTabs = document.getElementById('simStepTabs');


      // ===== PETUALANGAN MAKANAN (visual makanan berubah tiap organ) =====
      const FOOD_COLORS = {
        apple:   { color:'#f87171', mush:'#f5b3a8', dark:'#b91c1c' },
        chicken: { color:'#d9a066', mush:'#ead0a8', dark:'#8a4b14' },
        bread:   { color:'#f2c56b', mush:'#f7e3b0', dark:'#a8641c' }
      };
      var selectedFoodKey = 'apple'; var onFoodChange = null;
      const BROWN = '#8a5a3b';
      let animT = 0;
      let fxList = [];
      let fxTimer = 0;
      const STAGE_ORDER = ['mouth','esophagus','stomach','smallIntestine','largeIntestine','rectum','anus'];
      const TRAIL_W = [0, 11, 14, 14, 17, 15, 11];
      const trailLayer = document.getElementById('journeyTrail');
      const fxLayer = document.getElementById('journeyFx');
      const particleShapeEl = document.getElementById('particleShape');
      let trailEls = [];

      function hexToRgb(h){ h=h.replace('#',''); return [0,2,4].map(i=>parseInt(h.substr(i,2),16)); }
      function mixHex(a,b,t){ const A=hexToRgb(a),B=hexToRgb(b); return '#'+A.map((v,i)=>Math.round(v+(B[i]-v)*t).toString(16).padStart(2,'0')).join(''); }
      function foodArtNoShadow(key){ return (FOOD_VECTORS_INNER[key]||'').replace(/<ellipse cx="\d+" cy="9\d"[^>]*opacity="\.15"\/>/g,''); }

      function stageBounds(i){ const lo = i===0 ? 0 : SIM_STAGES[i-1].maxT; const hi = Math.min(1, SIM_STAGES[i].maxT); return [lo, hi]; }

      function buildTrail(){
        trailLayer.innerHTML = '';
        trailEls = [];
        for (let i=0;i<7;i++){
          const halo = document.createElementNS('http://www.w3.org/2000/svg','path');
          const core = document.createElementNS('http://www.w3.org/2000/svg','path');
          [halo,core].forEach(p=>{ p.setAttribute('d', journeyPath.getAttribute('d')); p.setAttribute('fill','none'); p.setAttribute('stroke-linecap','butt'); p.setAttribute('stroke-linejoin','round'); p.style.display='none'; trailLayer.appendChild(p); });
          halo.setAttribute('stroke','#ffffff'); halo.setAttribute('stroke-width', TRAIL_W[i]+5); halo.setAttribute('opacity','.8');
          core.setAttribute('stroke-width', TRAIL_W[i]); core.setAttribute('opacity','.95');
          trailEls.push({halo, core});
        }
        colorTrail();
      }
      function colorTrail(){
        const f = FOOD_COLORS[selectedFoodKey];
        trailEls.forEach((p,i)=>{ p.core.setAttribute('stroke', i<=2 ? f.color : i===3 ? f.mush : BROWN); });
      }
      function updateTrail(t){
        const L = journeyPath.getTotalLength();
        trailEls.forEach((p,i)=>{
          const [lo,hi] = stageBounds(i);
          const upto = Math.max(lo, Math.min(t, hi));
          const len = (upto-lo)*L;
          if (i===0 || len < 0.8){ p.halo.style.display='none'; p.core.style.display='none'; return; }
          const da = `${len.toFixed(1)} ${(L+20).toFixed(1)}`;
          [p.halo,p.core].forEach(el=>{ el.style.display=''; el.setAttribute('stroke-dasharray', da); el.setAttribute('stroke-dashoffset', (-lo*L).toFixed(1)); });
        });
      }

      function tangentAt(t){
        const L = journeyPath.getTotalLength();
        const d = t*L;
        const a = journeyPath.getPointAtLength(Math.max(0,d-3));
        const b = journeyPath.getPointAtLength(Math.min(L,d+3));
        return Math.atan2(b.y-a.y, b.x-a.x)*180/Math.PI;
      }

      function particleShape(idx, prog, t, ang){
        const f = FOOD_COLORS[selectedFoodKey];
        if (idx===0){
          if (prog < 0.5){
            const chew = 1 - 0.14*Math.abs(Math.sin(prog*38));
            return `<g transform="scale(${(0.34*chew).toFixed(3)}) translate(-50 -52)">${foodArtNoShadow(selectedFoodKey)}</g>`;
          }
          const j = i => Number((Math.sin(t*10+i*2.3)*1.6).toFixed(1));
          return `<g><circle cx="${-6+j(0)}" cy="${-3+j(1)}" r="3.8" fill="${f.color}" stroke="${f.dark}" stroke-width="1"/><circle cx="${5+j(2)}" cy="${-4+j(3)}" r="3.2" fill="${f.color}" stroke="${f.dark}" stroke-width="1"/><circle cx="${-1+j(4)}" cy="${4+j(5)}" r="3.6" fill="${f.color}" stroke="${f.dark}" stroke-width="1"/><circle cx="${7+j(6)}" cy="${4+j(7)}" r="2.6" fill="${f.color}" stroke="${f.dark}" stroke-width="1"/><circle cx="-9" cy="5" r="1.6" fill="#bae6fd"/><circle cx="8" cy="-9" r="1.6" fill="#bae6fd"/></g>`;
        }
        if (idx===1){
          const sq = 1 + 0.18*Math.sin(t*14);
          return `<g transform="rotate(${ang.toFixed(1)})"><ellipse rx="${(7.5*sq).toFixed(1)}" ry="${(4.4/sq).toFixed(1)}" fill="${f.color}" stroke="${f.dark}" stroke-width="1.2"/><ellipse cx="-2" cy="-1.5" rx="2.6" ry="1.1" fill="#fff" opacity=".55"/></g>`;
        }
        if (idx===2){
          const a = t*4; let orbit='', acid='';
          for (let k=0;k<3;k++){
            const aa=a+k*2.094; orbit += `<circle cx="${(5*Math.cos(aa)).toFixed(1)}" cy="${(4*Math.sin(aa)).toFixed(1)}" r="3.4" fill="${f.color}" opacity=".85"/>`;
            const ab=-a*1.4+k*2.094; acid += `<circle cx="${(13*Math.cos(ab)).toFixed(1)}" cy="${(11*Math.sin(ab)).toFixed(1)}" r="1.9" fill="#fde047" stroke="#ca8a04" stroke-width=".6"/>`;
          }
          return `<g><circle r="10" fill="${f.mush}" stroke="${f.dark}" stroke-width="1.4"/>${orbit}${acid}</g>`;
        }
        if (idx===3){
          return `<g transform="rotate(${ang.toFixed(1)})"><ellipse rx="7.5" ry="5" fill="${f.mush}" stroke="${f.dark}" stroke-width="1.2"/><ellipse cx="-2" cy="-1.5" rx="2.4" ry="1.1" fill="#fff" opacity=".6"/></g>`;
        }
        if (idx===4){
          const col = mixHex(f.mush, BROWN, Math.min(1, prog*1.2));
          return `<g transform="rotate(${ang.toFixed(1)})"><ellipse rx="9.5" ry="7" fill="${col}" stroke="#5b3a24" stroke-width="1.2"/><ellipse cx="-2.5" cy="-2" rx="3" ry="1.3" fill="#fff" opacity=".35"/></g>`;
        }
        const sc = idx===6 ? 0.85 : 1;
        return `<g transform="rotate(${ang.toFixed(1)}) scale(${sc})"><rect x="-9" y="-4.8" width="18" height="9.6" rx="4.8" fill="${BROWN}" stroke="#5b3a24" stroke-width="1.2"/><path d="M-5 -1.6 Q0 -3.2 5 -1.6" fill="none" stroke="#b98760" stroke-width="1.5" stroke-linecap="round"/></g>`;
      }

      function spawnFx(pt, ang, type){
        const rad = (ang+90)*Math.PI/180;
        const side = Math.random()<0.5 ? -1 : 1;
        const sp = 16 + Math.random()*14;
        const cols = type==='water' ? ['#38bdf8'] : ['#fde047','#4ade80','#fb923c'];
        fxList.push({ x:pt.x, y:pt.y, vx:Math.cos(rad)*side*sp, vy:Math.sin(rad)*side*sp, age:0, life:1.2, r: type==='water'?3.2:3.8, c: cols[Math.floor(Math.random()*cols.length)] });
      }
      function renderFx(){
        fxLayer.innerHTML = fxList.map(p=>`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r}" fill="${p.c}" stroke="#fff" stroke-width="1" opacity="${(1-p.age/p.life).toFixed(2)}"/>`).join('');
      }
      function stepFx(dtSec, t, idx, prog){
        const L = journeyPath.getTotalLength();
        const pt = journeyPath.getPointAtLength(t*L);
        fxTimer += dtSec;
        if (idx===3 && fxTimer>0.2){ fxTimer=0; spawnFx(pt, tangentAt(t), 'nutrient'); }
        else if (idx===4 && prog<0.7 && fxTimer>0.28){ fxTimer=0; spawnFx(pt, tangentAt(t), 'water'); }
        fxList.forEach(p=>{ p.age+=dtSec; p.x+=p.vx*dtSec; p.y+=p.vy*dtSec; });
        fxList = fxList.filter(p=>p.age<p.life);
        renderFx();
      }
      function clearFx(){ fxList=[]; fxTimer=0; renderFx(); }
      buildTrail();
      onFoodChange = () => { colorTrail(); if (foodParticle.style.display === 'block') updateParticlePosition(journeyT); };

      let activeSimIdx = 0;
      let journeyT = 0;
      let journeyRunning = false;
      let journeyRaf = null;
      let lastTimestamp = null;
      const JOURNEY_DURATION = 16000;
      // Durasi (detik) tiap organ, disamakan dengan kecepatan petualangan di V1
      // urutan: mulut, kerongkongan, lambung, usus halus, usus besar, rektum, anus
      const STAGE_SECONDS = [1.13, 1.96, 2.95, 5.26, 5.46, 0.54, 0.25];

      function renderSimTabs() {
        simStepTabs.innerHTML = '';
        SIM_STAGES.forEach((st, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          const isChecked = appState.simChecked.includes(st.id);
          btn.className = `sim-step-btn ${idx === activeSimIdx ? 'active' : ''} ${isChecked ? 'checked' : ''}`;
          btn.textContent = isChecked ? `${st.short} ✓` : st.short;
          btn.addEventListener('click', () => {
            sfx.click();
            journeyRunning = false;
            journeyDot.classList.remove('running');
            if (journeyRaf) cancelAnimationFrame(journeyRaf);
            journeyT = st.t;
            clearFx();
            updateParticlePosition(journeyT, idx);
          });
          simStepTabs.appendChild(btn);
        });
      }

      function renderSimDetail(idx) {
        activeSimIdx = idx;
        const st = SIM_STAGES[idx];
        renderSimTabs();

        document.getElementById('simOrganIcon').innerHTML = getOrganSVG(st.id, 38);
        document.getElementById('simStageTitle').textContent = st.title;
        document.getElementById('simProcessTags').innerHTML = st.tags.map(t => `<span class="pill-tag pill-type">${t}</span>`).join('');
        document.getElementById('simStageDesc').textContent = st.desc;
        document.getElementById('simCheckQ').textContent = st.q;

        const optsEl = document.getElementById('simCheckOpts');
        const fbEl = document.getElementById('simCheckFb');
        optsEl.innerHTML = '';
        const alreadyDone = appState.simChecked.includes(st.id);
        fbEl.textContent = alreadyDone ? `✓ ${st.fb}` : '';
        fbEl.style.color = '#15803d';

        st.opts.forEach((optText, i) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sim-opt-btn';
          btn.textContent = optText;
          if (alreadyDone && i === st.ans) btn.classList.add('correct');
          btn.addEventListener('click', () => {
            if (i === st.ans) {
              btn.classList.add('correct');
              fbEl.textContent = `✓ ${st.fb}`;
              fbEl.style.color = '#15803d';
              sfx.success();
              if (!appState.simChecked.includes(st.id)) {
                appState.simChecked.push(st.id);
                addPoints(10, `Cek Pemahaman: ${st.title}`);
                checkAndAwardBadges();
                renderSimTabs();
              }
            } else {
              btn.classList.add('wrong');
              fbEl.textContent = 'Belum tepat, yuk baca lagi penjelasan proses di atas lalu coba lagi!';
              fbEl.style.color = '#b91c1c';
              sfx.error();
            }
          });
          optsEl.appendChild(btn);
        });
      }

      document.getElementById('btnSimSpeak').addEventListener('click', (e) => {
        const st = SIM_STAGES[activeSimIdx];
        speakText(`${st.title}. ${st.desc}`, e.currentTarget);
      });

      function clearJourneyHighlight() {
        document.querySelectorAll('#exploreSvg .organ-shape, #exploreSvg .map-label').forEach(el => el.classList.remove('active-journey'));
      }

      function updateParticlePosition(t, forcedIdx = null) {
        const totalLen = journeyPath.getTotalLength();
        const pt = journeyPath.getPointAtLength(t * totalLen);
        foodParticle.style.display = 'block';
        foodParticle.setAttribute('transform', `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) scale(1.45)`);

        const idx = forcedIdx !== null ? forcedIdx : SIM_STAGES.findIndex(s => t <= s.maxT);
        const safeIdx = idx === -1 ? SIM_STAGES.length - 1 : idx;
        const stage = SIM_STAGES[safeIdx];
        const [lo, hi] = stageBounds(safeIdx);
        const prog = Math.max(0, Math.min(1, (t - lo) / (hi - lo || 1)));
        particleShapeEl.innerHTML = particleShape(safeIdx, prog, animT, tangentAt(t));
        updateTrail(t);
        journeyOrganLabel.textContent = `${stage.title} (${stage.tags.join(', ')})`;

        clearJourneyHighlight();
        const activeEl = document.querySelector(`#exploreSvg .organ-shape[data-organ="${stage.id}"]`);
        if (activeEl) activeEl.classList.add('active-journey');
        const activeLabel = document.querySelector(`#exploreSvg .map-label[data-organ="${stage.id}"]`);
        if (activeLabel) activeLabel.classList.add('active-journey');

        if (safeIdx !== activeSimIdx) renderSimDetail(safeIdx);
      }

      function animateJourney(timestamp) {
        if (!journeyRunning) return;
        if (!lastTimestamp) lastTimestamp = timestamp;
        const delta = timestamp - lastTimestamp;
        lastTimestamp = timestamp;

        animT += delta / 1000;
        { const _s = SIM_STAGES.findIndex(st => journeyT <= st.maxT); const _n = _s === -1 ? 6 : _s; const [_a,_b] = stageBounds(_n);
          journeyT += (delta / 1000) * ((_b - _a) / STAGE_SECONDS[_n]); }
        if (journeyT >= 1) {
          journeyT = 1;
          updateParticlePosition(journeyT, SIM_STAGES.length - 1);
          journeyRunning = false;
          journeyDot.classList.remove('running');
          journeyOrganLabel.textContent = 'Selesai! Perjalanan makanan tuntas';
          clearFx();
          sfx.success();
          return;
        }
        updateParticlePosition(journeyT);
        { const _i = SIM_STAGES.findIndex(s => journeyT <= s.maxT); const _k = _i === -1 ? 6 : _i; const [_lo,_hi] = stageBounds(_k); stepFx(delta/1000, journeyT, _k, (journeyT-_lo)/((_hi-_lo)||1)); }
        journeyRaf = requestAnimationFrame(animateJourney);
      }

      document.getElementById('btnJourneyStart').addEventListener('click', () => {
        sfx.click();
        if (journeyT >= 1) journeyT = 0;
        if (!journeyRunning) {
          journeyRunning = true;
          lastTimestamp = null;
          journeyDot.classList.add('running');
          journeyRaf = requestAnimationFrame(animateJourney);
        }
      });

      document.getElementById('btnJourneyPause').addEventListener('click', () => {
        sfx.click();
        journeyRunning = false;
        journeyDot.classList.remove('running');
        if (journeyRaf) cancelAnimationFrame(journeyRaf);
      });

      document.getElementById('btnJourneyReset').addEventListener('click', () => {
        sfx.click();
        journeyRunning = false;
        journeyDot.classList.remove('running');
        if (journeyRaf) cancelAnimationFrame(journeyRaf);
        journeyT = 0;
        foodParticle.style.display = 'none';
        updateTrail(0); clearFx(); animT = 0;
        clearJourneyHighlight();
        journeyOrganLabel.textContent = 'Siap berangkat dari Mulut';
        renderSimDetail(0);
      });

      renderSimDetail(0);
      renderProgressUI();

      /* =================================================================
         7. TAHAP 2: SUSUN ORGAN 2 LEVEL (PRD FITUR C)
         ================================================================= */
      const GAME_ORGANS = ['mouth', 'esophagus', 'liver', 'stomach', 'pancreas', 'largeIntestine', 'smallIntestine', 'rectum']
        .map(id => ORGANS.find(o => o.id === id));

      const SEQ_ORDER = ['mouth', 'esophagus', 'stomach', 'smallIntestine', 'largeIntestine', 'rectum', 'anus']
        .map(id => ORGANS.find(o => o.id === id));

      let currentGameLevel = 1;
      let placedOrgans = new Set();
      let selectedOrganId = null;

      const organTray = document.getElementById('organTray');
      const gameScoreEl = document.getElementById('gameScore');
      const gameFeedback = document.getElementById('gameFeedback');
      const gameWinBox = document.getElementById('gameWinBox');
      const mapGameArea = document.getElementById('mapGameArea');
      const sequenceGameArea = document.getElementById('sequenceGameArea');
      const btnGameHint = document.getElementById('btnGameHint');
      const hintBtnText = document.getElementById('hintBtnText');

      function shuffleArray(arr) {
        const copy = [...arr];
        for (let i = copy.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
      }

      function showGameFeedback(msg, type, targetEl = gameFeedback) {
        const iconMap = { ok: UI_SVG.checkCircle, err: UI_SVG.crossCircle, hint: UI_SVG.hintBulb };
        targetEl.innerHTML = `<span class="v-icon">${iconMap[type] || ''}</span><span>${msg}</span>`;
        targetEl.className = `game-feedback show ${type}`;
      }

      function updateLevelBadgesUI() {
        [1, 2].forEach(lvl => {
          const done = appState.gameLevelsDone.includes(lvl);
          document.getElementById(`lvlCheck${lvl}`).textContent = done ? '✓' : '';
          document.getElementById(`lvlBtn${lvl}`).classList.toggle('active', currentGameLevel === lvl);
        });
      }

      function markGameLevelDone(lvl) {
        if (!appState.gameLevelsDone.includes(lvl)) {
          appState.gameLevelsDone.push(lvl);
          addPoints(20, `Menyelesaikan Susun Organ Level ${lvl}`);
          checkAndAwardBadges();
        }
        updateLevelBadgesUI();
      }

      function initMapGame() {
        currentGameLevel = 1;
        placedOrgans.clear();
        selectedOrganId = null;

        mapGameArea.style.display = 'grid';
        sequenceGameArea.classList.remove('active');
        btnGameHint.style.display = 'inline-flex';
        document.getElementById('gameScorePill').innerHTML = `Skor: <span id="gameScore">0</span> / 8`;
        hintBtnText.textContent = 'Petunjuk';

        document.getElementById('trayTitle').textContent = 'Daftar 8 Organ Utama';
        document.getElementById('traySub').textContent = 'Seret organ ke lingkaran target, atau ketuk organ lalu ketuk lingkaran di tubuh.';

        organTray.className = 'organ-tray';
        gameFeedback.className = 'game-feedback';
        gameWinBox.classList.remove('show');

        document.querySelectorAll('#gameDropZones .drop-zone').forEach((zone, idx) => {
          zone.classList.remove('filled', 'hint-pulse', 'drag-over');
          const label = zone.querySelector('.zone-label');
          const vec = zone.querySelector('.zone-vector');
          if (label) {
            label.style.display = '';
            label.textContent = String(idx + 1);
          }
          if (vec) vec.innerHTML = '';
        });

        organTray.innerHTML = '';
        shuffleArray(GAME_ORGANS).forEach(org => {
          const btn = document.createElement('div');
          btn.className = 'draggable-organ';
          btn.draggable = true;
          btn.dataset.organ = org.id;
          btn.setAttribute('role', 'button');
          btn.setAttribute('tabindex', '0');
          btn.innerHTML = `<span class="v-icon">${getOrganSVG(org.id, 26)}</span><span>${org.name}</span>`;

          btn.addEventListener('click', () => {
            if (placedOrgans.has(org.id)) return;
            sfx.click();
            selectedOrganId = (selectedOrganId === org.id) ? null : org.id;
            updateSelectedTrayUI();
            if (selectedOrganId) {
              showGameFeedback(`Bagus! Sekarang klik lingkaran target yang tepat pada tubuh untuk "${org.name}".`, 'hint');
            }
          });

          btn.addEventListener('dragstart', (e) => {
            if (placedOrgans.has(org.id)) return;
            selectedOrganId = org.id;
            e.dataTransfer.setData('text/plain', org.id);
            updateSelectedTrayUI();
          });

          organTray.appendChild(btn);
        });
        updateLevelBadgesUI();
      }

      function updateSelectedTrayUI() {
        document.querySelectorAll('.draggable-organ').forEach(el => {
          const id = el.dataset.organ;
          el.classList.toggle('selected', id === selectedOrganId);
          el.classList.toggle('placed', placedOrgans.has(id));
        });
      }

      function attemptPlaceOrgan(organId, zoneEl) {
        if (!organId) {
          showGameFeedback('Pilih atau seret salah satu organ dari daftar sebelah kiri terlebih dahulu!', 'hint');
          return;
        }
        const targetZoneId = zoneEl.dataset.zone;
        if (placedOrgans.has(targetZoneId)) return;

        document.querySelectorAll('.drop-zone').forEach(z => z.classList.remove('hint-pulse'));

        if (organId === targetZoneId) {
          placedOrgans.add(organId);
          selectedOrganId = null;
          zoneEl.classList.add('filled');

          const orgData = GAME_ORGANS.find(o => o.id === organId);
          const label = zoneEl.querySelector('.zone-label');
          const vec = zoneEl.querySelector('.zone-vector');
          if (label) label.style.display = 'none';
          if (vec) vec.innerHTML = `<g transform="translate(-15, -15) scale(0.75)">${ORGAN_VECTORS_INNER[organId] || ''}</g>`;

          document.getElementById('gameScore').textContent = String(placedOrgans.size);
          updateSelectedTrayUI();

          if (placedOrgans.size === GAME_ORGANS.length) {
            sfx.fanfare();
            markGameLevelDone(1);
            showGameFeedback('Sempurna! Semua 8 organ di Level 1 tersusun tepat!', 'ok');
            document.getElementById('gameWinTitle').textContent = 'Hebat! Level 1 Selesai!';
            document.getElementById('gameWinDesc').textContent = 'Siap mencoba Level 2 (Urutan Pencernaan)?';
            document.getElementById('btnNextLevel').style.display = 'inline-flex';
            gameWinBox.classList.add('show');
          } else {
            sfx.success();
            showGameFeedback(`Benar! Itu adalah ${orgData.name}.`, 'ok');
          }
        } else {
          sfx.error();
          showGameFeedback('Ups! Posisi itu belum tepat. Coba ingat kembali letak organnya ya!', 'err');
        }
      }

      document.querySelectorAll('#gameDropZones .drop-zone').forEach(zone => {
        zone.addEventListener('click', () => attemptPlaceOrgan(selectedOrganId, zone));
        zone.addEventListener('dragover', (e) => { e.preventDefault(); if (!placedOrgans.has(zone.dataset.zone)) zone.classList.add('drag-over'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
        zone.addEventListener('drop', (e) => {
          e.preventDefault();
          zone.classList.remove('drag-over');
          attemptPlaceOrgan(e.dataTransfer.getData('text/plain') || selectedOrganId, zone);
        });
      });

      btnGameHint.addEventListener('click', () => {
        sfx.click();
        const remaining = GAME_ORGANS.filter(o => !placedOrgans.has(o.id));
        if (remaining.length === 0) return;

        const targetOrg = selectedOrganId && !placedOrgans.has(selectedOrganId)
          ? GAME_ORGANS.find(o => o.id === selectedOrganId)
          : remaining[0];
        selectedOrganId = targetOrg.id;
        updateSelectedTrayUI();

        document.querySelectorAll('.drop-zone').forEach(z => z.classList.remove('hint-pulse'));
        const targetZone = document.querySelector(`.drop-zone[data-zone="${targetOrg.id}"]`);
        if (targetZone) targetZone.classList.add('hint-pulse');

        showGameFeedback(`Petunjuk: Lingkaran yang berkedip kuning adalah posisi untuk "${targetOrg.name}"!`, 'hint');
      });

      // LEVEL 2: URUTAN PERJALANAN MAKANAN
      let seqSelectedIds = [];
      let seqShuffled = [];
      const seqPool = document.getElementById('seqPool');
      const seqSlots = document.getElementById('seqSlots');
      const seqFeedback = document.getElementById('seqFeedback');
      const seqWinBox = document.getElementById('seqWinBox');

      function initSequenceGame() {
        currentGameLevel = 2;
        seqSelectedIds = [];
        seqShuffled = shuffleArray(SEQ_ORDER);
        mapGameArea.style.display = 'none';
        sequenceGameArea.classList.add('active');
        btnGameHint.style.display = 'none';
        document.getElementById('gameScorePill').innerHTML = `Urutan: <span id="seqScore">0</span> / 7`;
        seqFeedback.className = 'game-feedback';
        seqWinBox.classList.remove('show');
        renderSequenceUI();
        updateLevelBadgesUI();
      }

      function renderSequenceUI(checkResults = null) {
        seqPool.innerHTML = '';
        seqShuffled.forEach(org => {
          const isUsed = seqSelectedIds.includes(org.id);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `seq-card ${isUsed ? 'used' : ''}`;
          btn.innerHTML = `<span style="display:flex;align-items:center;gap:10px;">${getOrganSVG(org.id, 24)} <span>${org.name}</span></span><span style="font-size:0.78rem;color:var(--primary);">+ Pilih</span>`;
          btn.addEventListener('click', () => {
            if (seqSelectedIds.length >= SEQ_ORDER.length) return;
            sfx.click();
            seqSelectedIds.push(org.id);
            seqFeedback.className = 'game-feedback';
            renderSequenceUI();
          });
          seqPool.appendChild(btn);
        });

        seqSlots.innerHTML = '';
        SEQ_ORDER.forEach((_, idx) => {
          const chosenId = seqSelectedIds[idx];
          const slot = document.createElement('div');
          let statusClass = '';
          if (checkResults && chosenId) statusClass = checkResults[idx] ? 'correct' : 'wrong';
          slot.className = `seq-slot ${chosenId ? 'filled' : ''} ${statusClass}`;

          if (chosenId) {
            const org = ORGANS.find(o => o.id === chosenId);
            slot.innerHTML = `
              <span style="display:flex;align-items:center;gap:10px;">
                <span class="seq-num">${idx + 1}</span>
                ${getOrganSVG(org.id, 22)}
                <span>${org.name}</span>
              </span>
              <span style="font-size:0.78rem;color:var(--text-muted);">Hapus ×</span>
            `;
            slot.addEventListener('click', () => {
              sfx.click();
              seqSelectedIds.splice(idx, 1);
              seqFeedback.className = 'game-feedback';
              renderSequenceUI();
            });
          } else {
            slot.innerHTML = `<span style="display:flex;align-items:center;gap:10px;color:var(--text-muted);"><span class="seq-num">${idx + 1}</span> <span>Klik organ urutan ke-${idx + 1}...</span></span>`;
          }
          seqSlots.appendChild(slot);
        });
        const scEl = document.getElementById('seqScore');
        if (scEl) scEl.textContent = String(seqSelectedIds.length);
      }

      document.getElementById('btnCheckSequence').addEventListener('click', () => {
        if (seqSelectedIds.length < SEQ_ORDER.length) {
          sfx.error();
          showGameFeedback('Lengkapi dulu semua 7 urutan organ sebelum memeriksa ya!', 'hint', seqFeedback);
          return;
        }
        const results = seqSelectedIds.map((id, i) => id === SEQ_ORDER[i].id);
        const correctCount = results.filter(Boolean).length;
        renderSequenceUI(results);

        if (correctCount === SEQ_ORDER.length) {
          sfx.fanfare();
          markGameLevelDone(2);
          showGameFeedback('Luar biasa! Urutan perjalanan makanan dari Mulut sampai Anus benar semua!', 'ok', seqFeedback);
          seqWinBox.classList.add('show');
        } else {
          sfx.error();
          showGameFeedback(`${correctCount} dari 7 posisi sudah benar (hijau). Klik kotak merah untuk memperbaiki urutannya!`, 'err', seqFeedback);
        }
      });

      document.getElementById('btnClearSequence').addEventListener('click', () => {
        sfx.click();
        seqSelectedIds = [];
        seqFeedback.className = 'game-feedback';
        renderSequenceUI();
      });

      document.querySelectorAll('.level-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          sfx.click();
          const lvl = Number(btn.dataset.level);
          if (lvl === 2) initSequenceGame();
          else initMapGame();
        });
      });

      document.getElementById('btnNextLevel').addEventListener('click', () => {
        sfx.click();
        if (currentGameLevel === 1) initSequenceGame();
      });

      document.getElementById('btnGameReset').addEventListener('click', () => {
        sfx.click();
        if (currentGameLevel === 2) initSequenceGame();
        else initMapGame();
      });

      initMapGame();

      /* =================================================================
         8. TAHAP 3: MISI DETEKTIF PENCERNAAN (4 KASUS PRD FITUR B)
         ================================================================= */
      const DETECTIVE_MISSIONS = [
        {
          id: 'm1', badge: 'Misi 1', shortTitle: 'Kasus Sembelit Raka',
          title: 'Mengapa Raka Mengalami Sembelit?',
          organIcon: 'largeIntestine',
          story: 'Sudah 3 hari Raka susah buang air besar dan perutnya terasa begah. Ternyata Raka jarang minum air putih dan sering menahan rasa mulas saat asyik bermain gim.',
          q1: 'Organ pencernaan mana yang menyerap air sehingga feses Raka menjadi keras?',
          opts1: ['Usus Besar & Rektum', 'Kerongkongan', 'Hati', 'Rongga Mulut'],
          ans1: 0,
          q2: 'Solusi terbaik agar sembelit Raka sembuh dan tidak terulang adalah...',
          opts2: ['Minum cukup air putih, makan sayur-buah, & jangan tahan BAB', 'Mengurangi minum air agar perut tidak penuh', 'Hanya makan gorengan setiap hari', 'Tidur sepanjang hari tanpa bergerak'],
          ans2: 0,
          explain: 'Usus besar bertugas menyerap air. Jika tubuh kurang cairan dan kita menahan BAB di rektum, air terus terserap sehingga feses mengeras (sembelit). Rajin minum air putih dan makan berserat membuat BAB lancar!'
        },
        {
          id: 'm2', badge: 'Misi 2', shortTitle: 'Kurang Makanan Berserat',
          title: 'Apa Akibat Jarang Makan Makanan Berserat?',
          organIcon: 'smallIntestine',
          story: 'Budi hampir setiap hari hanya makan nasi dengan mi instan atau sosis tanpa sayur dan buah. Lama-kelamaan pencernaannya terasa lambat, mudah lemas, dan buang air besar tidak teratur.',
          q1: 'Bagaimana serat dari sayur dan buah membantu sistem pencernaan kita?',
          opts1: ['Membantu mendorong sisa makanan di usus dengan lancar', 'Menggantikan fungsi gigi mengunyah', 'Menghasilkan asam lambung berlebih', 'Menghentikan gerak peristaltik'],
          ans1: 0,
          q2: 'Pilihan menu harian yang paling baik untuk membantu Budi adalah...',
          opts2: ['Menambahkan sayur bening, buah apel/pepaya, dan roti gandum', 'Menambah porsi mi instan menjadi dua bungkus', 'Minum minuman bersoda setiap selesai makan', 'Tidak makan nasi sama sekali'],
          ans2: 0,
          explain: 'Serat alami dari buah, sayur, dan biji-bijian membantu kerja usus halus dan usus besar agar pergerakan sisa makanan lancar serta menyehatkan bakteri baik di usus.'
        },
        {
          id: 'm3', badge: 'Misi 3', shortTitle: 'Lupa Cuci Tangan',
          title: 'Mengapa Kita Harus Mencuci Tangan Sebelum Makan?',
          organIcon: 'stomach',
          story: 'Sepulang bermain di taman, Siti langsung mengambil kue jajanan tanpa mencuci tangan. Malam harinya, perut Siti mulas dan mengalami diare (buang air besar cair berulang kali).',
          q1: 'Apa penyebab utama Siti mengalami sakit perut dan diare?',
          opts1: ['Kuman/bakteri dari tangan kotor masuk lewat mulut ke lambung & usus', 'Siti mengunyah kue terlalu pelan', 'Pankreas menghasilkan terlalu banyak vitamin', 'Kerongkongan tidak mau mendorong kue'],
          ans1: 0,
          q2: 'Kebiasaan sehat yang wajib dilakukan Siti agar tidak diare lagi adalah...',
          opts2: ['Cuci tangan pakai sabun dengan air mengalir sebelum makan & setelah dari toilet', 'Makan lebih cepat agar kuman tidak sempat ikut', 'Hanya mengelap tangan ke baju sebelum makan', 'Berhenti makan buah-buahan'],
          ans2: 0,
          explain: 'Kuman yang menempel di tangan kotor dapat masuk melalui mulut menuju saluran pencernaan dan menginfeksi usus sehingga terjadi diare. Mencuci tangan dengan sabun membunuh kuman sebelum masuk tubuh.'
        },
        {
          id: 'm4', badge: 'Misi 4', shortTitle: 'Pola Makan Tidak Teratur',
          title: 'Apa Akibat Kebiasaan Makan Tidak Teratur?',
          organIcon: 'stomach',
          story: 'Dinda sering melewatkan sarapan dan baru makan saat sore hari. Akibatnya, perut bagian atas Dinda sering terasa perih, mual, dan kembung (gejala sakit maag).',
          q1: 'Organ mana yang dindingnya teriritasi oleh cairan asam saat perut dibiarkan kosong terlalu lama?',
          opts1: ['Lambung', 'Anus', 'Usus Buntu', 'Rongga Mulut'],
          ans1: 0,
          q2: 'Langkah pencegahan terbaik untuk menjaga kesehatan lambung Dinda adalah...',
          opts2: ['Makan teratur 3 kali sehari (sarapan, siang, malam) & hindari jajan terlalu pedas saat perut kosong', 'Hanya makan satu kali dalam sehari dalam porsi sangat besar', 'Minum kopi di pagi hari tanpa sarapan', 'Langsung tidur tengkurap setelah makan'],
          ans2: 0,
          explain: 'Lambung tetap memproduksi asam lambung untuk mencerna makanan. Jika jadwal makan tidak teratur, asam lambung dapat mengiritasi dinding lambung dan menimbulkan rasa perih (maag).'
        }
      ];

      let activeMissionIdx = 0;

      function renderDetectiveList() {
        const listEl = document.getElementById('detectiveMissionList');
        listEl.innerHTML = '';
        DETECTIVE_MISSIONS.forEach((m, idx) => {
          const isSolved = appState.detectiveSolved.includes(m.id);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `detective-tab ${idx === activeMissionIdx ? 'active' : ''} ${isSolved ? 'solved' : ''}`;
          btn.innerHTML = `
            <div class="mission-badge-icon">${isSolved ? UI_SVG.checkCircle : getOrganSVG(m.organIcon, 26)}</div>
            <div>
              <div style="font-size:0.75rem;font-weight:900;color:var(--primary);text-transform:uppercase;">${m.badge} ${isSolved ? '• Selesai' : ''}</div>
              <div style="font-size:0.92rem;font-weight:900;color:var(--primary-darker);">${m.shortTitle}</div>
            </div>
          `;
          btn.addEventListener('click', () => { sfx.click(); loadDetectiveMission(idx); });
          listEl.appendChild(btn);
        });
        document.getElementById('detectiveCount').textContent = String(appState.detectiveSolved.length);
      }

      function loadDetectiveMission(idx) {
        activeMissionIdx = idx;
        const m = DETECTIVE_MISSIONS[idx];
        const isSolved = appState.detectiveSolved.includes(m.id);
        renderDetectiveList();

        document.getElementById('caseArt').innerHTML = getOrganSVG(m.organIcon, 54);
        document.getElementById('caseBadge').textContent = m.badge;
        document.getElementById('caseTitle').textContent = m.title;
        document.getElementById('caseStory').textContent = m.story;
        document.getElementById('step1Question').textContent = m.q1;
        document.getElementById('step2Question').textContent = m.q2;

        const s1Opts = document.getElementById('step1Options');
        const s2Opts = document.getElementById('step2Options');
        const s1Fb = document.getElementById('step1Feedback');
        const s2Fb = document.getElementById('step2Feedback');
        const s2Box = document.getElementById('step2Box');
        const expBox = document.getElementById('detectiveExplain');

        s1Opts.innerHTML = '';
        s2Opts.innerHTML = '';
        s1Fb.textContent = '';
        s2Fb.textContent = '';

        function unlockStep2() {
          s2Box.style.opacity = '1';
          s2Box.style.pointerEvents = 'auto';
        }

        if (isSolved) {
          unlockStep2();
          expBox.classList.add('show');
          document.getElementById('detectiveExplainText').textContent = m.explain;
        } else {
          s2Box.style.opacity = '0.55';
          s2Box.style.pointerEvents = 'none';
          expBox.classList.remove('show');
        }

        m.opts1.forEach((txt, i) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'detective-opt';
          btn.textContent = txt;
          if (isSolved && i === m.ans1) btn.classList.add('correct');
          btn.addEventListener('click', () => {
            if (i === m.ans1) {
              btn.classList.add('correct');
              s1Fb.textContent = '✓ Tepat! Sekarang lanjut ke Langkah 2 untuk memilih solusinya.';
              s1Fb.style.color = '#15803d';
              sfx.success();
              unlockStep2();
            } else {
              btn.classList.add('wrong');
              s1Fb.textContent = 'Belum tepat, coba baca kembali cerita kasus di atas ya!';
              s1Fb.style.color = '#b91c1c';
              sfx.error();
            }
          });
          s1Opts.appendChild(btn);
        });

        m.opts2.forEach((txt, i) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'detective-opt';
          btn.textContent = txt;
          if (isSolved && i === m.ans2) btn.classList.add('correct');
          btn.addEventListener('click', () => {
            if (i === m.ans2) {
              btn.classList.add('correct');
              s2Fb.textContent = '✓ Solusi yang sangat tepat!';
              s2Fb.style.color = '#15803d';
              expBox.classList.add('show');
              document.getElementById('detectiveExplainText').textContent = m.explain;
              sfx.fanfare();
              if (!appState.detectiveSolved.includes(m.id)) {
                appState.detectiveSolved.push(m.id);
                addPoints(20, `Menyelesaikan ${m.badge}: ${m.shortTitle}`);
                checkAndAwardBadges();
                renderDetectiveList();
              }
              updateDetectiveNextBtns();
            } else {
              btn.classList.add('wrong');
              s2Fb.textContent = 'Solusi itu kurang sehat! Coba pilih kebiasaan yang menyehatkan pencernaan.';
              s2Fb.style.color = '#b91c1c';
              sfx.error();
            }
          });
          s2Opts.appendChild(btn);
        });

        updateDetectiveNextBtns();
      }

      function updateDetectiveNextBtns() {
        const allDone = appState.detectiveSolved.length >= DETECTIVE_MISSIONS.length;
        document.getElementById('btnNextMission').style.display = activeMissionIdx < DETECTIVE_MISSIONS.length - 1 ? 'inline-flex' : 'none';
        document.getElementById('btnDetectiveToQuiz').style.display = allDone ? 'inline-flex' : 'none';
      }

      document.getElementById('btnNextMission').addEventListener('click', () => {
        sfx.click();
        loadDetectiveMission((activeMissionIdx + 1) % DETECTIVE_MISSIONS.length);
      });

      document.getElementById('btnCaseSpeak').addEventListener('click', (e) => {
        const m = DETECTIVE_MISSIONS[activeMissionIdx];
        speakText(`${m.title}. ${m.story}`, e.currentTarget);
      });

      loadDetectiveMission(0);

      /* =================================================================
         9. TAHAP 4: KUIS REFLEKSI VARIATIF (8 SOAL - PRD FITUR D)
         ================================================================= */
      const QUIZ_QUESTIONS = [
        {
          type: 'mcq', typeLabel: 'Pilihan Ganda', diff: 'Mudah', diffClass: 'pill-easy',
          q: 'Saat mengunyah nasi atau roti cukup lama di mulut, rasanya jadi agak manis. Hal ini terjadi karena bantuan...',
          options: ['Asam lambung', 'Enzim Amilase pada air liur', 'Cairan empedu', 'Bakteri di usus besar'],
          answer: 1,
          explanation: 'Air liur mengandung enzim Amilase yang mulai mengubah karbohidrat (nasi/roti) menjadi gula sederhana sehingga terasa manis.'
        },
        {
          type: 'tf', typeLabel: 'Benar / Salah', diff: 'Mudah', diffClass: 'pill-easy',
          q: 'Pernyataan: "Gerakan meremas dan mendorong makanan di kerongkongan menuju lambung disebut gerak peristaltik."',
          options: ['BENAR', 'SALAH'],
          answer: 0,
          explanation: 'BENAR! Otot kerongkongan melakukan gerak peristaltik agar makanan dapat turun ke lambung dengan lancar.'
        },
        {
          type: 'mcq', typeLabel: 'Pilihan Ganda', diff: 'Sedang', diffClass: 'pill-med',
          q: 'Di organ manakah sari-sari makanan diserap masuk ke dalam darah untuk diedarkan ke seluruh tubuh?',
          options: ['Kerongkongan', 'Lambung', 'Usus Halus', 'Rektum'],
          answer: 2,
          explanation: 'Usus halus memiliki dinding berjonjot halus (vili) yang bertugas menyerap sari-sari makanan ke dalam aliran darah.'
        },
        {
          type: 'tf', typeLabel: 'Benar / Salah', diff: 'Sedang', diffClass: 'pill-med',
          q: 'Pernyataan: "Makanan yang kita makan akan masuk langsung ke dalam organ Hati untuk dikunyah."',
          options: ['BENAR', 'SALAH'],
          answer: 1,
          explanation: 'SALAH! Hati adalah organ pelengkap. Makanan tidak masuk ke hati, melainkan hati membuat cairan empedu dan mengirimkannya untuk membantu memecah lemak di usus halus.'
        },
        {
          type: 'case', typeLabel: 'Soal Kasus', diff: 'Sedang', diffClass: 'pill-med',
          caseText: 'Kasus: Dinda sering melewatkan sarapan pagi dan baru makan siang pukul 3 sore. Perut bagian atasnya sering terasa perih dan mual.',
          q: 'Berdasarkan kasus Dinda, zat di lambung yang dapat mengiritasi dinding lambung saat perut kosong adalah...',
          options: ['Asam lambung', 'Air liur', 'Vitamin K', 'Sari makanan'],
          answer: 0,
          explanation: 'Asam lambung berguna membunuh kuman, namun jika perut sering kosong terlalu lama, asam ini dapat mengiritasi dinding lambung.'
        },
        {
          type: 'case', typeLabel: 'Soal Kasus', diff: 'Menantang', diffClass: 'pill-hard',
          caseText: 'Kasus: Raka jarang makan sayur dan buah serta kurang minum air putih sehingga ia mengalami sembelit (sulit buang air besar).',
          q: 'Organ pencernaan mana yang tugasnya menyerap air dari sisa makanan sehingga kekurangan air membuat feses mengeras?',
          options: ['Pankreas', 'Usus Besar', 'Kerongkongan', 'Kantong Empedu'],
          answer: 1,
          explanation: 'Usus besar menyerap air dari sisa makanan. Jika kurang minum dan kurang serat, kotoran menjadi keras dan sulit dikeluarkan.'
        },
        {
          type: 'order', typeLabel: 'Mengurutkan Proses', diff: 'Menantang', diffClass: 'pill-hard',
          q: 'Urutkan 4 proses perjalanan makanan berikut dari yang paling awal hingga akhir!',
          items: [
            { id: 's1', text: 'Makanan dikunyah gigi & dibasahi air liur di Mulut' },
            { id: 's2', text: 'Makanan diaduk & dibersihkan dari kuman di Lambung' },
            { id: 's3', text: 'Sari-sari makanan diserap ke darah di Usus Halus' },
            { id: 's4', text: 'Air diserap kembali & sisa dibentuk jadi feses di Usus Besar' }
          ],
          correctOrder: ['s1', 's2', 's3', 's4'],
          explanation: 'Urutan yang benar adalah: Mulut (dikunyah) → Lambung (diaduk & dibunuh kumannya) → Usus Halus (penyerapan gizi) → Usus Besar (penyerapan air).'
        },
        {
          type: 'mcq', typeLabel: 'Pilihan Ganda', diff: 'Menantang', diffClass: 'pill-hard',
          q: 'Hati dan Pankreas disebut organ pelengkap pencernaan. Mengapa peran keduanya sangat penting?',
          options: [
            'Karena keduanya membantu menghasilkan cairan empedu dan enzim pemecah zat gizi untuk usus halus',
            'Karena keduanya tempat menyimpan feses sementara',
            'Karena keduanya menggantikan tugas gigi mengunyah makanan',
            'Karena keduanya berfungsi memompa darah ke paru-paru'
          ],
          answer: 0,
          explanation: 'Hati menghasilkan empedu untuk memecah lemak, sedangkan pankreas menghasilkan enzim lengkap (amilase, tripsin, lipase) yang dikirim ke usus halus.'
        }
      ];

      let quizIdx = 0;
      let quizScore = 0;
      let quizAnswered = false;
      let currentOrderList = [];

      const quizQuestionArea = document.getElementById('quizQuestionArea');
      const quizResultArea = document.getElementById('quizResultArea');
      const quizCounter = document.getElementById('quizCounter');
      const quizProgressFill = document.getElementById('quizProgressFill');
      const quizBadgesRow = document.getElementById('quizBadgesRow');
      const quizCaseBox = document.getElementById('quizCaseBox');
      const quizQuestionText = document.getElementById('quizQuestionText');
      const quizOptions = document.getElementById('quizOptions');
      const quizOrderArea = document.getElementById('quizOrderArea');
      const quizOrderListEl = document.getElementById('quizOrderList');
      const quizExplanation = document.getElementById('quizExplanation');
      const quizExpTitle = document.getElementById('quizExpTitle');
      const quizExpText = document.getElementById('quizExpText');
      const btnQuizNext = document.getElementById('btnQuizNext');

      function renderQuizQuestion() {
        quizAnswered = false;
        const item = QUIZ_QUESTIONS[quizIdx];

        quizCounter.textContent = `Soal ${quizIdx + 1} dari ${QUIZ_QUESTIONS.length}`;
        quizProgressFill.style.width = `${(quizIdx / QUIZ_QUESTIONS.length) * 100}%`;
        quizBadgesRow.innerHTML = `<span class="pill-tag pill-type">${item.typeLabel}</span><span class="pill-tag ${item.diffClass}">Tingkat: ${item.diff}</span>`;

        if (item.caseText) {
          quizCaseBox.textContent = item.caseText;
          quizCaseBox.classList.add('show');
        } else {
          quizCaseBox.classList.remove('show');
        }

        quizQuestionText.textContent = item.q;
        quizExplanation.classList.remove('show');
        btnQuizNext.style.display = 'none';

        if (item.type === 'order') {
          quizOptions.style.display = 'none';
          quizOrderArea.style.display = 'block';
          document.getElementById('btnCheckQuizOrder').disabled = false;
          currentOrderList = shuffleArray(item.items);
          // Pastikan tidak langsung terurut sempurna saat awal
          if (currentOrderList.every((x, i) => x.id === item.correctOrder[i])) {
            [currentOrderList[0], currentOrderList[1]] = [currentOrderList[1], currentOrderList[0]];
          }
          renderQuizOrderItems();
        } else {
          quizOrderArea.style.display = 'none';
          quizOptions.style.display = item.type === 'tf' ? 'grid' : 'flex';
          quizOptions.className = item.type === 'tf' ? 'quiz-options tf-grid' : 'quiz-options';
          quizOptions.innerHTML = '';
          const letters = ['A', 'B', 'C', 'D'];
          item.options.forEach((optText, i) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'quiz-option';
            btn.innerHTML = `<span class="opt-letter">${item.type === 'tf' ? (i === 0 ? '✓' : '×') : letters[i]}</span> <span>${optText}</span>`;
            btn.addEventListener('click', () => handleQuizAnswer(i, btn));
            quizOptions.appendChild(btn);
          });
        }
      }

      function renderQuizOrderItems(locked = false) {
        quizOrderListEl.innerHTML = '';
        currentOrderList.forEach((obj, idx) => {
          const row = document.createElement('div');
          row.className = 'quiz-order-item';
          row.innerHTML = `
            <span style="display:flex;align-items:center;gap:10px;">
              <span class="seq-num">${idx + 1}</span>
              <span>${obj.text}</span>
            </span>
            <div class="order-controls">
              <button type="button" class="btn-order-move" ${locked || idx === 0 ? 'disabled' : ''} aria-label="Pindah ke atas">↑</button>
              <button type="button" class="btn-order-move" ${locked || idx === currentOrderList.length - 1 ? 'disabled' : ''} aria-label="Pindah ke bawah">↓</button>
            </div>
          `;
          const [btnUp, btnDown] = row.querySelectorAll('.btn-order-move');
          btnUp.addEventListener('click', () => {
            sfx.click();
            [currentOrderList[idx - 1], currentOrderList[idx]] = [currentOrderList[idx], currentOrderList[idx - 1]];
            renderQuizOrderItems();
          });
          btnDown.addEventListener('click', () => {
            sfx.click();
            [currentOrderList[idx + 1], currentOrderList[idx]] = [currentOrderList[idx], currentOrderList[idx + 1]];
            renderQuizOrderItems();
          });
          quizOrderListEl.appendChild(row);
        });
      }

      document.getElementById('btnCheckQuizOrder').addEventListener('click', () => {
        if (quizAnswered) return;
        quizAnswered = true;
        document.getElementById('btnCheckQuizOrder').disabled = true;
        renderQuizOrderItems(true);

        const item = QUIZ_QUESTIONS[quizIdx];
        const isCorrect = currentOrderList.every((obj, i) => obj.id === item.correctOrder[i]);
        finishQuestionFeedback(isCorrect, item.explanation);
      });

      function handleQuizAnswer(selectedIndex, clickedBtn) {
        if (quizAnswered) return;
        quizAnswered = true;
        const item = QUIZ_QUESTIONS[quizIdx];
        const allBtns = quizOptions.querySelectorAll('.quiz-option');
        allBtns.forEach(b => b.disabled = true);

        const isCorrect = selectedIndex === item.answer;
        if (isCorrect) {
          clickedBtn.classList.add('correct');
        } else {
          clickedBtn.classList.add('wrong');
          allBtns[item.answer].classList.add('correct');
        }
        finishQuestionFeedback(isCorrect, item.explanation);
      }

      function finishQuestionFeedback(isCorrect, explanation) {
        if (isCorrect) {
          quizScore++;
          quizExpTitle.innerHTML = `${UI_SVG.checkCircle}<span>Jawaban Benar! Pembahasan:</span>`;
          quizExpTitle.style.color = '#15803d';
          sfx.success();
        } else {
          quizExpTitle.innerHTML = `${UI_SVG.crossCircle}<span>Kurang Tepat. Pembahasan:</span>`;
          quizExpTitle.style.color = '#b91c1c';
          sfx.error();
        }
        quizExpText.textContent = explanation;
        quizExplanation.classList.add('show');
        quizProgressFill.style.width = `${((quizIdx + 1) / QUIZ_QUESTIONS.length) * 100}%`;

        btnQuizNext.innerHTML = (quizIdx === QUIZ_QUESTIONS.length - 1)
          ? `<span>Lihat Hasil Akhir</span> ${UI_SVG.trophy}`
          : `<span>Soal Berikutnya</span> ${UI_SVG.arrowRight}`;
        btnQuizNext.style.display = 'inline-flex';
      }

      btnQuizNext.addEventListener('click', () => {
        sfx.click();
        if (quizIdx < QUIZ_QUESTIONS.length - 1) {
          quizIdx++;
          renderQuizQuestion();
        } else {
          showQuizResult();
        }
      });

      function showQuizResult() {
        quizQuestionArea.style.display = 'none';
        quizResultArea.classList.add('show');

        const total = QUIZ_QUESTIONS.length;
        const pct = Math.round((quizScore / total) * 100);
        const firstComplete = !appState.quizCompleted;
        appState.quizCompleted = true;
        if (pct > appState.quizBestPct) appState.quizBestPct = pct;
        if (firstComplete) addPoints(25, 'Menyelesaikan Kuis Refleksi');
        else saveState();
        checkAndAwardBadges();

        let stars = 1, mood = 'study';
        let headline = 'Yuk, Belajar Lagi Bareng Si Apel!';
        let msg = 'Tidak apa-apa! Kamu bisa kembali ke Peta Jelajah Organ atau Misi Detektif untuk memperkuat pemahamanmu.';

        if (pct >= 80) {
          stars = 3; mood = 'excited';
          headline = 'Luar Biasa! Kamu Ahli Sistem Pencernaan!';
          msg = 'Pemahamanmu tentang organ, proses mekanis-kimiawi, dan kesehatan pencernaan sangat hebat!';
          sfx.fanfare();
        } else if (pct >= 50) {
          stars = 2; mood = 'encourage';
          headline = 'Bagus! Semangat Sedikit Lagi!';
          msg = 'Kamu sudah memahami sebagian besar materi. Coba ulangi kuis untuk meraih 3 bintang!';
          sfx.success();
        }

        document.getElementById('resultStars').innerHTML = [1, 2, 3].map((n, i) =>
          `<span class="star-pop" style="animation-delay:${i * 0.14}s;">${UI_SVG.star(n <= stars)}</span>`
        ).join('');
        document.getElementById('resultMascot').innerHTML = getMascotSVG(mood);
        document.getElementById('resultHeadline').textContent = headline;
        document.getElementById('resultScoreText').textContent = `${quizScore} / ${total} (${pct}%)`;
        document.getElementById('resultMessage').textContent = msg;
      }

      function resetQuiz() {
        quizIdx = 0; quizScore = 0;
        quizResultArea.classList.remove('show');
        quizQuestionArea.style.display = 'block';
        renderQuizQuestion();
      }

      document.getElementById('btnQuizRetry').addEventListener('click', () => { sfx.click(); resetQuiz(); });
      document.getElementById('btnQuizBackExplore').addEventListener('click', () => { resetQuiz(); switchView('view-explore'); });
      renderQuizQuestion();

      /* =================================================================
         10. REKAP, LENCANA & SERTIFIKAT DIGITAL (PRD FITUR E)
         ================================================================= */
      const certNameInput = document.getElementById('certNameInput');
      const certDisplayName = document.getElementById('certDisplayName');

      certNameInput.value = appState.studentName || '';
      certNameInput.addEventListener('input', () => {
        appState.studentName = certNameInput.value.trim();
        certDisplayName.textContent = appState.studentName || 'Petualang Hebat';
        saveState();
      });

      function renderRecapView() {
        checkAndAwardBadges();
        document.getElementById('recapTotalPoints').textContent = `${appState.points} Poin`;

        const stats = [
          { label: 'Tahap 1: Jelajah 11 Organ', val: `${appState.studiedOrgans.length} / 11 Organ`, ok: appState.studiedOrgans.length >= 11 },
          { label: 'Tahap 1: Cek Pemahaman Simulasi', val: `${appState.simChecked.length} / 7 Tahap`, ok: appState.simChecked.length >= 4 },
          { label: 'Tahap 2: Susun Organ (2 Level)', val: `${appState.gameLevelsDone.length} / 2 Level`, ok: appState.gameLevelsDone.length >= 2 },
          { label: 'Tahap 3: Misi Detektif Pencernaan', val: `${appState.detectiveSolved.length} / 4 Misi`, ok: appState.detectiveSolved.length >= 4 },
          { label: 'Tahap 4: Skor Kuis Terbaik', val: `${appState.quizBestPct}%`, ok: appState.quizBestPct >= 80 }
        ];

        document.getElementById('recapStatList').innerHTML = stats.map(s => `
          <div class="recap-stat-row">
            <span>${s.label}</span>
            <span style="color:${s.ok ? 'var(--success)' : 'var(--primary-dark)'};">${s.val} ${s.ok ? '✓' : ''}</span>
          </div>
        `).join('');

        document.getElementById('badgesGrid').innerHTML = BADGES_META.map(b => {
          const earned = appState.badges.includes(b.id);
          return `
            <div class="badge-card ${earned ? 'earned' : ''}">
              <div class="b-icon">${UI_SVG.star(earned)}</div>
              <h4>${b.name}</h4>
              <p>${b.desc}</p>
            </div>
          `;
        }).join('');

        certDisplayName.textContent = appState.studentName || 'Petualang Hebat';
        document.getElementById('certPoints').textContent = `${appState.points} Poin`;
        document.getElementById('certBadgesCount').textContent = `${appState.badges.length} / 5`;
        document.getElementById('certBestQuiz').textContent = `${appState.quizBestPct}%`;

        const isReady = appState.badges.length >= 3 || appState.quizCompleted;
        document.getElementById('certFrame').classList.toggle('locked', !isReady);
        document.getElementById('certStatusMsg').textContent = isReady
          ? 'Selamat! Sertifikatmu sudah terbuka. Ketik namamu lalu unduh atau cetak!'
          : 'Selesaikan Kuis Refleksi atau kumpulkan minimal 3 lencana untuk membuka sertifikat penuh (kamu tetap bisa melihat pratinjaunya).';
      }

      // Unduh Sertifikat PNG via HTML5 Canvas
      document.getElementById('btnDownloadCert').addEventListener('click', () => {
        sfx.success();
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 800;
        const ctx = canvas.getContext('2d');

        // Background
        const grad = ctx.createLinearGradient(0, 0, 1200, 800);
        grad.addColorStop(0, '#fffdf7');
        grad.addColorStop(1, '#fce7ec');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 1200, 800);

        // Border
        ctx.strokeStyle = '#b9506f';
        ctx.lineWidth = 14;
        ctx.strokeRect(30, 30, 1140, 740);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 4;
        ctx.strokeRect(50, 50, 1100, 700);

        ctx.textAlign = 'center';
        ctx.fillStyle = '#b9506f';
        ctx.font = 'bold 26px Nunito, sans-serif';
        ctx.fillText('PENGHARGAAN MEDIA PEMBELAJARAN IPAS KELAS VI SD', 600, 130);

        ctx.fillStyle = '#6b2a3f';
        ctx.font = '900 58px Nunito, sans-serif';
        ctx.fillText('SERTIFIKAT AHLI PENCERNAAN', 600, 210);

        ctx.fillStyle = '#76525f';
        ctx.font = 'bold 28px Nunito, sans-serif';
        ctx.fillText('Diberikan dengan bangga kepada:', 600, 290);

        const student = appState.studentName || 'Petualang Hebat';
        ctx.fillStyle = '#8f3a55';
        ctx.font = '900 56px Nunito, sans-serif';
        ctx.fillText(student, 600, 380);

        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(320, 405);
        ctx.lineTo(880, 405);
        ctx.stroke();

        ctx.fillStyle = '#3d212b';
        ctx.font = '600 26px Nunito, sans-serif';
        ctx.fillText('Telah menyelesaikan Petualangan Sistem Pencernaan Manusia', 600, 470);
        ctx.fillText('meliputi Jelajah & Simulasi Organ, Susun Organ, Misi Detektif, dan Kuis Refleksi.', 600, 512);

        ctx.fillStyle = '#6b2a3f';
        ctx.font = 'bold 26px Nunito, sans-serif';
        ctx.fillText(`Total Poin: ${appState.points}   |   Lencana: ${appState.badges.length}/5   |   Skor Kuis Terbaik: ${appState.quizBestPct}%`, 600, 620);

        ctx.fillStyle = '#76525f';
        ctx.font = 'bold 22px Nunito, sans-serif';
        ctx.fillText('Pemandu Belajar: Si Apel Segar • Media Interaktif IPAS Fase C', 600, 700);

        const link = document.createElement('a');
        link.download = `Sertifikat_Pencernaan_${student.replace(/\s+/g, '_')}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
      });

      document.getElementById('btnPrintCert').addEventListener('click', () => {
        sfx.click();
        window.print();
      });

      document.getElementById('btnResetAllData').addEventListener('click', () => {
        if (!confirm('Yakin ingin menghapus seluruh progres belajar, poin, dan lencana?')) return;
        appState = JSON.parse(JSON.stringify(defaultState));
        certNameInput.value = '';
        saveState();
        renderProgressUI();
        renderSimDetail(0);
        initMapGame();
        loadDetectiveMission(0);
        resetQuiz();
        renderRecapView();
        showToast('Progres Direset', 'Semua tahap siap dimulai dari awal.');
      });

      updateGlobalHUD();
    })();
