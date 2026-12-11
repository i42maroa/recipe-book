const fs = require('node:fs');
const path = require('node:path');

exports.readMigration = name => {
  const file = name.endsWith('.sql') ? name : name + '.sql';
  for (const directory of ['migrations', 'history', 'history/20261211']) {
    const target = path.resolve(__dirname, '../../supabase', directory, file);
    if (fs.existsSync(target)) return fs.readFileSync(target, 'utf8');
  }
  throw new Error('Migration not found: ' + file);
};
