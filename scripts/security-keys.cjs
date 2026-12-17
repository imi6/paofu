'use strict';
const { randomBytes } = require('node:crypto');

function main([purpose, ...extra]) {
  if (!extra.length && purpose === 'field') {
    console.log(randomBytes(16).toString('hex'));
  } else if (!extra.length && purpose === 'admin') {
    const { Secret } = require('otpauth');
    console.log(new Secret({ size: 20 }).base32);
  } else {
    console.log('node scripts/security-keys.cjs field | admin');
    if (purpose !== '--help') process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { main };
