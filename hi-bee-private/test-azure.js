require('dotenv').config();
const fs = require('fs');

async function testAzureTTS() {
  const azureSpeechKey = process.env.AZURE_SPEECH_KEY;
  const azureSpeechRegion = process.env.AZURE_SPEECH_REGION;

  console.log('Key length:', azureSpeechKey?.length);
  console.log('Region:', azureSpeechRegion);

  if (!azureSpeechKey || !azureSpeechRegion) {
    console.error('Credentials missing');
    return;
  }

  const url = `https://${azureSpeechRegion}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const ssml = `<speak version='1.0' xml:lang='te-IN' xmlns='http://www.w3.org/2001/10/synthesis'>
  <voice name='te-IN-ShrutiNeural'>
    <prosody rate='0%'>? '! ΅? -???, ?? Z %?</prosody>
  </voice>
</speak>`;

  console.log('Sending request to', url);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': azureSpeechKey,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-16khz-128kbitrate-mono-mp3',
        'User-Agent': 'hi-bee',
      },
      body: ssml,
    });

    if (!response.ok) {
      const text = await response.text();
      console.error('Azure TTS API Error:', response.status, text);
    } else {
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      fs.writeFileSync('test_audio.mp3', buffer);
      console.log('Azure TTS Success! Saved to test_audio.mp3. Size:', buffer.length);
    }
  } catch (err) {
    console.error('Fetch error:', err);
  }
}

testAzureTTS();
