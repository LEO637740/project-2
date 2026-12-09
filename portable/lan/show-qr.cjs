const QRCode = require('./vendor/QRCode');
const correction = require('./vendor/QRCode/QRErrorCorrectLevel');

exports.showQr = function showQr(address) {
  const code = new QRCode(-1, correction.M);
  code.addData(address);
  code.make();
  const quiet = 4;
  const size = code.getModuleCount();
  const dark = (r, c) => r >= 0 && c >= 0 && r < size && c < size && code.isDark(r, c);
  const blocks = [' ', '▄', '▀', '█'];
  for (let row = -quiet; row < size + quiet; row += 2) {
    let line = '';
    for (let col = -quiet; col < size + quiet; col++) {
      line += blocks[(dark(row, col) ? 2 : 0) + (dark(row + 1, col) ? 1 : 0)];
    }
    console.log('\x1b[30;107m' + line + '\x1b[0m');
  }
};
