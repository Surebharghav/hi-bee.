const text = "నమస్కారం";
const targetLang = "te-IN";
const tl = targetLang.split('-')[0].toLowerCase();
const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;

async function test() {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const json = await response.json();
  let translated = '';
  for (const item of json[0]) {
    if (item && item[0]) translated += item[0];
  }
  console.log('Translated:', translated);
}
test();
