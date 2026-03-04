document.addEventListener('DOMContentLoaded', () => {
  const chatForm = document.getElementById('chatForm');
  const userInput = document.getElementById('userInput');
  const sendBtn = document.getElementById('sendBtn');
  const chatContainer = document.getElementById('chatContainer');
  const fileInfo = document.getElementById('fileInfo');

  // NAČÍTANIE HISTÓRIE
  chrome.storage.local.get(['chatHistory'], (result) => {
    if (result.chatHistory && result.chatHistory.length > 0) {
      chatContainer.innerHTML = '';
      result.chatHistory.forEach(msg => {
        appendMessage(msg.text, msg.type, false);
      });
    } else {
      chatContainer.innerHTML = '<div class="message system">Ako ti môžem dnes pomôcť s týmto dokumentom?</div>';
    }
  });

  function saveToStorage(text, type) {
    chrome.storage.local.get(['chatHistory'], (result) => {
      let history = result.chatHistory || [];
      history.push({ text: text, type: type });
      if (history.length > 50) history = history.slice(history.length - 50);
      chrome.storage.local.set({ chatHistory: history });
    });
  }

  // Pomocná funkcia na aktualizáciu info o súbore
  function updateFileInfo(docType, title) {
    if (!fileInfo) return;
    if (!docType || !title) {
      fileInfo.textContent = 'Nezistený súbor.';
      return;
    }

    let typeLabel = '';
    if (docType === 'document') typeLabel = 'Google Docs';
    else if (docType === 'spreadsheet') typeLabel = 'Google Sheets';
    else if (docType === 'presentation') typeLabel = 'Google Slides';
    else typeLabel = 'Neznámy typ';

    fileInfo.textContent = `${typeLabel} · ${title}`;
  }

  userInput.addEventListener('input', () => {
    sendBtn.disabled = userInput.value.trim() === '';
    userInput.style.height = 'auto';
    userInput.style.height = (userInput.scrollHeight) + 'px';
  });

  userInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sendBtn.disabled) chatForm.dispatchEvent(new Event('submit'));
    }
  });

  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = userInput.value.trim();
    if (!text) return;

    appendMessage(text, 'user', true);

    userInput.value = '';
    userInput.style.height = 'auto';
    sendBtn.disabled = true;

    const loadingId = 'msg-' + Date.now();
    const loadingDiv = document.createElement('div');
    loadingDiv.className = 'message ai loading';
    loadingDiv.id = loadingId;
    loadingDiv.textContent = '...';
    chatContainer.appendChild(loadingDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;

    try {
      let documentId = null;
      let authToken = null;
      let docType = null;
      let docTitle = null;

      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const currentTab = tabs[0];

      console.log("Zistený aktívny tab:", currentTab ? currentTab.url : "Žiadny");

      if (currentTab && currentTab.url) {
        const url = currentTab.url;

        if (url.includes("/document/d/")) {
          docType = "document";
          const match = url.match(/\/document\/d\/([a-zA-Z0-9-_]+)/);
          if (match && match[1]) documentId = match[1];
        } else if (url.includes("/spreadsheets/d/")) {
          docType = "spreadsheet";
          const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
          if (match && match[1]) documentId = match[1];
        } else if (url.includes("/presentation/d/")) {
          docType = "presentation";
          const match = url.match(/\/presentation\/d\/([a-zA-Z0-9-_]+)/);
          if (match && match[1]) documentId = match[1];
        }

        // Keď nič nevieme, môžeme aspoň zobraziť názov tabu (bez typu)
        if (currentTab.title) {
          docTitle = currentTab.title;
        }
      }

      if (documentId && docType) {
        console.log("Nájdený Google súbor:", docType, "ID:", documentId);

        authToken = await new Promise((resolve, reject) => {
          chrome.identity.getAuthToken({ 'interactive': true }, function (token) {
            if (chrome.runtime.lastError) {
              console.error("Chyba autentifikácie:", chrome.runtime.lastError);
              reject(chrome.runtime.lastError);
            } else {
              resolve(token);
            }
          });
        });

        // Aktualizujeme info o súbore (typ + názov tabu / dokumentu)
        updateFileInfo(docType, docTitle || 'Bez názvu');
      } else {
        console.warn("Nenašiel sa Google Docs/Sheets/Slides súbor alebo URL.");
        updateFileInfo(null, null);
      }

      const response = await fetch('http://localhost:3000/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          docId: documentId,
          docType: docType,
          token: authToken
        })
      });

      if (!response.ok) throw new Error('Chyba servera');

      const data = await response.json();

      const loadElement = document.getElementById(loadingId);
      if (loadElement) loadElement.remove();

      appendMessage(data.reply, 'ai', true);

    } catch (error) {
      console.error(error);
      const loadElement = document.getElementById(loadingId);
      if (loadElement) loadElement.remove();
      appendMessage('Nastala chyba pri komunikácii so serverom. Skús to znova.', 'ai', false);
    }
  });

  function appendMessage(text, typeClass, shouldSave = false) {
    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${typeClass}`;
    msgDiv.textContent = text;

    chatContainer.appendChild(msgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;

    if (shouldSave) saveToStorage(text, typeClass);
  }

  // --- TLAČIDLO NEW CHAT ---
  const newChatBtn = document.getElementById('newChatBtn');
  if (newChatBtn) {
    newChatBtn.addEventListener('click', async () => {
      chrome.storage.local.remove(['chatHistory'], () => {
        chatContainer.innerHTML = '<div class="message system">Pamäť bola vymazaná. Začíname odznova!</div>';
      });

      try {
        await fetch('http://localhost:3000/api/clear', {
          method: 'POST'
        });
      } catch (e) {
        console.error("Nepodarilo sa vymazať históriu na serveri.");
      }

      // Po vymazaní môžeme tiež resetnúť zobrazenie informácie o súbore
      updateFileInfo(null, null);
    });
  }
});
