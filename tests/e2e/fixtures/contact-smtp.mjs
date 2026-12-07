import net from 'node:net';
import fs from 'node:fs';
const storage = process.argv[2];
let deliveryNumber = 0;
let temporaryFailures = 0;
const server = net.createServer(socket => {
  let input = '', recipient = '', body = [], inData = false;
  socket.setEncoding('utf8');
  function reply(value) { socket.write(value + '\r\n'); }
  reply('220 anei-contact.test SMTP');
  socket.on('error', () => {});
  socket.on('data', chunk => {
    input += chunk;
    for (let boundary = input.indexOf('\r\n'); boundary !== -1; boundary = input.indexOf('\r\n')) {
      const line = input.slice(0, boundary);
      input = input.slice(boundary + 2);
      if (inData) {
        if (line === '.') {
          fs.writeFileSync(storage + '/' + (++deliveryNumber) + '.json', JSON.stringify({ recipient, mime: body.join('\r\n') }));
          reply('250 2.0.0 Accepted');
          body = [];
          inData = false;
        } else {
          body.push(line.replace(/^\.\./, '.'));
        }
      } else if (/^(EHLO|HELO) /i.test(line)) reply('250 anei-contact.test');
      else if (/^MAIL FROM:/i.test(line)) reply('250 2.1.0 Sender OK');
      else if (/^RCPT TO:/i.test(line)) {
        recipient = /<([^>]+)>/.exec(line)?.[1] || '';
        if (recipient === 'flaky-contact@example.test' && temporaryFailures++ === 0) reply('451 4.2.0 Try again');
        else if (!recipient.endsWith('@example.test')) reply('550 5.7.1 Test recipients only');
        else reply('250 2.1.5 Recipient OK');
      } else if (line === 'DATA') {
        inData = true;
        reply('354 End mail with a dot');
      } else if (line === 'QUIT') {
        reply('221 Bye');
        socket.end();
      } else reply('250 OK');
    }
  });
});
const port = Number(process.argv[3] || process.env.CONTACT_TEST_SMTP_PORT || 2527);
server.listen(port, '127.0.0.1', () => console.log(`Local capture SMTP ready on 127.0.0.1:${port}`));
