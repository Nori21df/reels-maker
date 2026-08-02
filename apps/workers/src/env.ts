import { loadEnvFile } from "node:process";

try { loadEnvFile(); }
catch { /* Environment variables may already be supplied by the host. */ }
