import net from 'node:net';
import fs from 'node:fs';
const storage = process.argv[2];
// Optional local Mailpit SMTP port: mail for recipients outside @example.test is relayed there
// (journeys read it through the Mailpit API). Without it, those recipients are refused as before.
const relayPort = Number(process.argv[4] || process.env.CONTACT_TEST_SMTP_RELAY_PORT || 0);
let deliveryNumber = 0;
let temporaryFailures = 0;

function relayToMailpit(sender, recipients, mime) {
  return new Promise((resolve, reject) => {
    const commands = [
      'EHLO anei-contact.test',
      `MAIL FROM:<${sender}>`,
      ...recipients.map((r) => `RCPT TO:<${r}>`),
      'DATA',
    ];
    const socket = net.connect(relayPort, '127.0.0.1');
    let buffer = '';
    let step = -1; // -1 waits for the 220 greeting
    let sentBody = false;
    socket.setEncoding('utf8');
    socket.setTimeout(10_000, () => socket.destroy(new Error('Mailpit relay timeout')));
    socket.on('error', reject);
    socket.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\r\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        // Only the last line of a reply has a space after the code ("250 ok" vs "250-ext").
        if (!/^\d{3} /.test(line)) continue;
        if (Number(line.slice(0, 3)) >= 400) {
          socket.destroy();
          reject(new Error(`Mailpit relay refused: ${line}`));
          return;
        }
        if (sentBody) {
          socket.end('QUIT\r\n');
          resolve();
          return;
        }
        step += 1;
        if (step < commands.length) {
          socket.write(commands[step] + '\r\n');
        } else {
          const body = mime.split('\r\n').map((l) => (l.startsWith('.') ? '.' + l : l)).join('\r\n');
          socket.write(body + '\r\n.\r\n');
          sentBody = true;
        }
      }
    });
  });
}

const server = net.createServer(socket => {
  let input = '', sender = '', recipient = '', hasLocal = false, relayRecipients = [], body = [], inData = false;
  let busy = false;
  socket.setEncoding('utf8');
  function reply(value) { socket.write(value + '\r\n'); }
  reply('220 anei-contact.test SMTP');
  socket.on('error', () => {});

  function processInput() {
    for (let boundary = input.indexOf('\r\n'); boundary !== -1 && !busy; boundary = input.indexOf('\r\n')) {
      const line = input.slice(0, boundary);
      input = input.slice(boundary + 2);
      if (inData) {
        if (line === '.') {
          const mime = body.join('\r\n');
          const targets = relayRecipients;
          const storeLocally = hasLocal || targets.length === 0;
          body = [];
          inData = false;
          relayRecipients = [];
          hasLocal = false;
          if (storeLocally) {
            fs.writeFileSync(storage + '/' + (++deliveryNumber) + '.json', JSON.stringify({ recipient, mime }));
          }
          if (targets.length > 0) {
            // Hold further commands until Mailpit has answered, so replies stay in order.
            busy = true;
            relayToMailpit(sender, targets, mime)
              .then(() => reply('250 2.0.0 Accepted'))
              .catch((err) => { console.error(String(err)); reply('451 4.3.0 Relay failed'); })
              .finally(() => { busy = false; processInput(); });
          } else {
            reply('250 2.0.0 Accepted');
          }
        } else {
          body.push(line.replace(/^\.\./, '.'));
        }
      } else if (/^(EHLO|HELO) /i.test(line)) reply('250 anei-contact.test');
      else if (/^MAIL FROM:/i.test(line)) {
        sender = /<([^>]*)>/.exec(line)?.[1] || '';
        relayRecipients = [];
        hasLocal = false;
        reply('250 2.1.0 Sender OK');
      } else if (/^RCPT TO:/i.test(line)) {
        recipient = /<([^>]+)>/.exec(line)?.[1] || '';
        if (recipient === 'flaky-contact@example.test' && temporaryFailures++ === 0) reply('451 4.2.0 Try again');
        else if (recipient.endsWith('@example.test')) { hasLocal = true; reply('250 2.1.5 Recipient OK'); }
        else if (relayPort > 0) { relayRecipients.push(recipient); reply('250 2.1.5 Recipient OK (relayed)'); }
        else reply('550 5.7.1 Test recipients only');
      } else if (line === 'DATA') {
        inData = true;
        reply('354 End mail with a dot');
      } else if (line === 'QUIT') {
        reply('221 Bye');
        socket.end();
      } else reply('250 OK');
    }
  }

  socket.on('data', chunk => {
    input += chunk;
    processInput();
  });
});
const port = Number(process.argv[3] || process.env.CONTACT_TEST_SMTP_PORT || 2527);
server.listen(port, '127.0.0.1', () => console.log(`Local capture SMTP ready on 127.0.0.1:${port}${relayPort ? ` (relay -> 127.0.0.1:${relayPort})` : ''}`));
