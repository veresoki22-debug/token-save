import { openDatabase } from '../src/main/modules/storage/database';
const db = openDatabase(process.argv[2]);
console.log('conversations:', db.prepare('SELECT COUNT(*) as c FROM conversations').get());
console.log('messages:', db.prepare('SELECT COUNT(*) as c FROM messages').get());
