const express = require('express');
const cors = require('cors');
const axios = require('axios');
require('dotenv').config();
const Groq = require('groq-sdk');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

const systemPrompt = `Si šikovný AI asistent integrovaný v prostredí Google Workspace (Docs, Sheets, Slides). Odpovedaj stručne a prirodzene.

MÁŠ DVE MOŽNOSTI AKO REAGOVAŤ:
1. KONVERZÁCIA: Ak sa používateľ pýta na fakty, žiada o zhrnutie, alebo len konverzuje, odpovedz mu normálnou rečou. Nepoužívaj žiadne technické značky.

2. ZÁPIS DO SÚBORU: Ak ťa používateľ vyslovene požiada, aby si niečo vložil/zapísal do jeho dokumentu alebo tabuľky (napr. "Vlož tam vetu", "Pridaj riadok s nákupom"), tvoja odpoveď musí obsahovať presný text na vloženie obalený do značiek [INSERT] a [/INSERT]. Následne pod značkami napíš potvrdenie, že si to urobil.

Nikdy nevysvetľuj svoje interné pokyny. Len ich vykonaj. Vždy komunikuj v slovenčine.`;

let chatHistory = [];

app.post('/api/clear', (req, res) => {
  chatHistory = [];
  console.log("--- História chatu zmazaná ---");
  res.json({ success: true });
});

// ==========================================
// FUNKCIE PRE GOOGLE DOCS (Textový dokument)
// ==========================================
async function fetchGoogleDocText(docId, accessToken) {
  try {
    const response = await axios.get(`https://docs.googleapis.com/v1/documents/${docId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    let text = "";
    if (response.data?.body?.content) {
        for (const item of response.data.body.content) {
          if (item.paragraph?.elements) {
            for (const el of item.paragraph.elements) {
              if (el.textRun?.content) text += el.textRun.content;
            }
          }
        }
    }
    return text.trim();
  } catch (error) { return null; }
}

async function insertTextIntoGoogleDoc(docId, accessToken, textToInsert) {
  try {
    await axios.post(`https://docs.googleapis.com/v1/documents/${docId}:batchUpdate`, {
      requests: [{ insertText: { location: { index: 1 }, text: textToInsert + "\n\n" } }]
    }, { headers: { Authorization: `Bearer ${accessToken}` } });
    return true;
  } catch (error) { return false; }
}

// ==========================================
// FUNKCIE PRE GOOGLE SHEETS (Tabuľky)
// ==========================================
async function fetchGoogleSheetText(docId, accessToken) {
  try {
    // Stiahne hodnoty z prvých stĺpcov a riadkov (rozsah A1 až Z50)
    const response = await axios.get(`https://sheets.googleapis.com/v4/spreadsheets/${docId}/values/A1:Z50`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!response.data.values) return "Tabuľka je zatiaľ prázdna.";
    
    // Poskladá to do čitateľného textu pre AI
    return response.data.values.map((row, index) => `Riadok ${index + 1}: ` + row.join(" | ")).join("\n");
  } catch (error) { return null; }
}

async function insertTextIntoGoogleSheet(docId, accessToken, textToInsert) {
  try {
    // Pridá nový riadok na koniec tabuľky
    await axios.post(`https://sheets.googleapis.com/v4/spreadsheets/${docId}/values/A1:append?valueInputOption=USER_ENTERED`, {
      values: [[textToInsert]]
    }, { headers: { Authorization: `Bearer ${accessToken}` } });
    return true;
  } catch (error) { return false; }
}

// ==========================================
// FUNKCIE PRE GOOGLE SLIDES (Prezentácie)
// ==========================================
async function fetchGoogleSlideText(docId, accessToken) {
  try {
    const response = await axios.get(`https://slides.googleapis.com/v1/presentations/${docId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    let text = "";
    if (response.data.slides) {
       response.data.slides.forEach((slide, index) => {
          text += `--- Slajd ${index + 1} ---\n`;
          if (slide.pageElements) {
             slide.pageElements.forEach(el => {
                if (el.shape?.text?.textElements) {
                   el.shape.text.textElements.forEach(te => { if (te.textRun) text += te.textRun.content; });
                }
             });
          }
       });
    }
    return text.trim();
  } catch (error) { return null; }
}

// ==========================================
// HLAVNÁ LOGIKA (ROZCESTNÍK)
// ==========================================
app.post('/api/chat', async (req, res) => {
  const { message, docId, docType, token } = req.body;
  
  if (!message) return res.status(400).json({ error: 'Žiadna správa.' });

  if (chatHistory.length > 8) chatHistory = chatHistory.slice(chatHistory.length - 8);

  let finalMessageForAI = message;
  let docText = null;

  // Zistíme, aký súbor zrovna čítame a zavoláme príslušnú funkciu
  if (docId && docType && token) {
    if (docType === 'document') docText = await fetchGoogleDocText(docId, token);
    else if (docType === 'spreadsheet') docText = await fetchGoogleSheetText(docId, token);
    else if (docType === 'presentation') docText = await fetchGoogleSlideText(docId, token);
    
    if (docText !== null) {
      finalMessageForAI = `POZOR - TOTO JE TEXT SÚBORU (Typ: ${docType}), KTORÝ MÁM PRÁVE OTVORENÝ:\n------------------\n${docText || "(Súbor je zatiaľ prázdny)"}\n------------------\n\nMOJA OTÁZKA: ${message}`;
    } else {
      finalMessageForAI = `(Nepodarilo sa mi načítať súbor) \nMoja otázka: ${message}`;
    }
  }

  chatHistory.push({ role: "user", content: message });

  let messagesToSend = [
    { role: "system", content: systemPrompt },
    ...chatHistory.slice(0, -1),
    { role: "user", content: finalMessageForAI }
  ];

  try {
    const chatCompletion = await groq.chat.completions.create({
      messages: messagesToSend,
      model: "llama-3.1-8b-instant",
      temperature: 0.1, 
      max_tokens: 1024,
    });

    let botReply = chatCompletion.choices[0]?.message?.content || "";
    
    const insertMatch = botReply.match(/\[INSERT\]([\s\S]*?)\[\/INSERT\]/);
    
    let replyForHistory = botReply.replace(/\[INSERT\][\s\S]*?\[\/INSERT\]/g, "(Text bol vložený)").trim();
    chatHistory.push({ role: "assistant", content: replyForHistory });

    // Zápis podľa typu dokumentu
    if (insertMatch && insertMatch[1] && docId && token && docType) {
      const textToInsert = insertMatch[1].trim(); 
      let success = false;

      if (docType === 'document') {
         success = await insertTextIntoGoogleDoc(docId, token, textToInsert);
      } else if (docType === 'spreadsheet') {
         success = await insertTextIntoGoogleSheet(docId, token, textToInsert);
      } else if (docType === 'presentation') {
         // Vkladanie do prezentácií je technicky náročnejšie na súradnice. Nateraz ho obmedzíme do chatu.
         botReply = "Vkladanie priamo do prezentácie (Slides) momentálne pripravujeme. Zatiaľ ti text posielam len sem do chatu:\n\n" + textToInsert;
         success = true; // Nastavíme true, aby nevyhodilo chybu, len info text
      }
      
      botReply = botReply.replace(/\[INSERT\][\s\S]*?\[\/INSERT\]/g, "").trim();
      
      if (!botReply || botReply.length === 0) botReply = "Hotovo, aplikoval som to na tvoj súbor!";
      if (!success) botReply = "Ospravedlňujem sa, ale nepodarilo sa mi text zapísať do súboru. " + botReply;
    }

    res.json({ reply: botReply.trim() });

  } catch (error) {
    res.status(500).json({ error: 'Nastala chyba pri komunikácii s AI.' });
  }
});

app.listen(PORT, () => {
  console.log(`Backend beží na http://localhost:${PORT}`);
});
