// Prueba del reconocimiento de nombres con lecturas reales defectuosas. Uso: node test/names.js
const assert = require('assert'), Names = require('../names.js'), data = require('../vendor/cards.json');
(async () => {
  const names = await Names.build(data), read = t => names.match(t, 'es');
  for (const [text, name] of [['Astucia del guardabosque', "Ranger's Guile"], ['Pnow Devil', 'Snow Devil'], ['Dauthi @mbrace Ce', 'Dauthi Embrace'],
    ['Seaunch Defenders', 'Staunch Defenders'], ['Escorpion gigante', 'Giant Scorpion'], ['Flight', 'Flight'], ['Anillo solar', 'Sol Ring']]) {
    const m = read(text); assert.strictEqual(m?.card.name, name, text); assert(m.score >= .82, text);
  }
  // Ruido y nombres de otros idiomas: nunca con nota suficiente para darlos por buenos
  for (const text of ['Ve', 'ST Se TUNES VE NW', 'Spécialiste en collets lunaire', 'Sorvegliante degli Eterni', 'Halic de fiseon']) assert(!(read(text)?.score >= .8), text);
  // Un nombre cortado no puede pasar por otro más corto
  assert.strictEqual(read('Cuidadora de Saruli').card.name, 'Saruli Caretaker');
  assert.strictEqual(read('Cuidadora de'), null, 'hay varias que empiezan así');
  assert.strictEqual(read('Cuidadora').longer, true); assert.strictEqual(read('Anillo solar').longer, false);
  console.log('OK nombres');
})();
