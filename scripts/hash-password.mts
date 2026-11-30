// Gera o hash da senha do painel para ADMIN_PASSWORD_HASH.
// Uso: npm run senha -- "nova senha"
import { hashPassword } from "../src/lib/password.ts";
const password = process.argv[2];
if (!password) {
  console.error('Uso: npm run senha -- "nova senha"');
  process.exit(1);
}
console.log(await hashPassword(password));
