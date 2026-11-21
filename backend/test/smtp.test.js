const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const {
  createTransport,
} = require("../services/notification/src/modules/notification/delivery");
test("email adapter sends through SMTP and requires an accepted recipient", async () => {
  let message = "";
  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    socket.write("220 localhost test SMTP\r\n");
    let buffer = "",
      data = false;
    socket.on("data", (chunk) => {
      buffer += chunk;
      while (buffer.includes("\r\n")) {
        const index = buffer.indexOf("\r\n"),
          line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (data) {
          if (line === ".") {
            data = false;
            socket.write("250 queued\r\n");
          } else message += line + "\n";
        } else if (/^(EHLO|HELO)/.test(line)) socket.write("250 localhost\r\n");
        else if (line === "DATA") {
          data = true;
          socket.write("354 send message\r\n");
        } else if (line === "QUIT") {
          socket.end("221 goodbye\r\n");
        } else socket.write("250 ok\r\n");
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const transport = createTransport({
    smtpHost: "127.0.0.1",
    smtpPort: server.address().port,
    smtpFrom: "cinema@example.test",
  });
  try {
    const result = await transport.sendMail({
      from: "cinema@example.test",
      to: "customer@example.test",
      subject: "Booking confirmed",
      text: "Seats A1, A2",
    });
    assert.deepEqual(result.accepted, ["customer@example.test"]);
    assert.match(message, /Seats A1, A2/);
  } finally {
    transport.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
