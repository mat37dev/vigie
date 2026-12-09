// Import this first in a script that reads the environment: the imports after it then see the variables of
// `.env`. (Imports run in order, and some modules read `process.env` as soon as they are loaded.)
import { loadDotEnv } from "./env";

loadDotEnv();
