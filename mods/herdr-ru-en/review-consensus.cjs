const { tally } = require('./consensus-rules.js');

module.exports = { tally };

if (require.main === module) {
  try {
    console.log(JSON.stringify(tally(...process.argv.slice(2))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
