import fs from 'fs';
import { VertexAI } from '@google-cloud/vertexai';

async function test() {
  const vertex = new VertexAI({ project: 'convertionalai', location: 'us-central1' });
  const model = vertex.getGenerativeModel({ model: 'gemini-2.5-flash' });
  const result = await model.generateContent("Say hello in Telugu");
  const text = result.response.candidates[0].content.parts[0].text;
  fs.writeFileSync('test_gemini.txt', text, 'utf-8');
}
test();
