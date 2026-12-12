// Run: npm test
const assert = require('assert');
const { parse } = require('../src/parser');

const ios = [
  '[26/02/2023, 18:30:00] Friends 🎉: ‎Messages and calls are end-to-end encrypted. No one outside of this chat can read them.',
  '[26/02/2023, 18:30:05] Friends 🎉: ‎Alice created group "Friends 🎉"',
  '[26/02/2023, 18:30:51] Alice: ‎<attached: 00000014-STICKER-2023-02-26-18-30-51.webp>',
  '[26/02/2023, 19:33:15] ~ Bob: Hello *world* _there_',
  'second line of Bob',
  '[26/02/2023, 19:33:50] Alice: ‎<attached: 00000035-PHOTO-2023-02-26-19-33-50.jpg>',
  '[26/02/2023, 19:34:00] Alice: ‎image omitted',
  '[26/02/2023, 19:35:00] Bob: ‎This message was deleted.',
  '[26/02/2023, 19:36:00] Bob: fixed typo‎ <This message was edited>',
  '[12/12/26], 21:53:12] Name1: typo-variant header',
].join('\n');
let r = parse(ios);
assert.strictEqual(r.messages.length, 9);
assert.strictEqual(r.groupName, 'Friends 🎉');
assert.ok(r.messages[0].system && r.messages[1].system);
assert.strictEqual(r.messages[2].kind, 'sticker');
assert.strictEqual(r.messages[3].sender, 'Bob');
assert.strictEqual(r.messages[3].text, 'Hello *world* _there_\nsecond line of Bob');
assert.strictEqual(r.messages[4].kind, 'image');
assert.strictEqual(r.messages[5].kind, 'omitted');
assert.strictEqual(r.messages[6].kind, 'deleted');
assert.ok(r.messages[7].edited && r.messages[7].text === 'fixed typo');
assert.strictEqual(r.messages[8].text, 'typo-variant header');
assert.strictEqual(new Date(r.messages[3].ts).getMonth(), 1); // February
assert.deepStrictEqual(r.participants.map(p => p.name).sort(), ['Alice', 'Bob', 'Name1']);

// US-style 12h clock, 2-digit year
r = parse('[2/26/23, 9:05:01 PM] Al: hi\n[2/27/23, 12:00:00 AM] Al: midnight');
assert.strictEqual(new Date(r.messages[0].ts).getDate(), 26);
assert.strictEqual(new Date(r.messages[0].ts).getHours(), 21);
assert.strictEqual(new Date(r.messages[1].ts).getHours(), 0);

// Android
r = parse('26/02/2023, 19:33 - Messages are end-to-end encrypted.\n26/02/2023, 19:34 - Bob: IMG-20230226-WA0001.jpg (file attached)\nnice pic\n26/02/2023, 19:35 - Bob: <Media omitted>');
assert.ok(r.messages[0].system);
assert.strictEqual(r.messages[1].kind, 'image');
assert.strictEqual(r.messages[1].text, 'nice pic');
assert.strictEqual(r.messages[2].kind, 'omitted');
console.log('parser tests passed');
