// Side-effect module: imported first by server.js so every git process the
// backend spawns inherits the hardened config (see gitHardening.js).
import { hardenGitEnv } from './gitHardening.js';

hardenGitEnv(process.env);
