#!/usr/bin/env node
/**
 * Generate a fresh master key encryption key (MASTER_KEK) for the
 * project-secrets envelope encryption system. Run once per environment;
 * store the output in your env / secrets manager as SECRETS_MASTER_KEK.
 *
 * NEVER commit this value, NEVER log it, NEVER paste it into chat.
 *
 * Rotation procedure: see docs/runbooks/master-kek-rotation.md.
 */
import { randomBytes } from 'node:crypto';

const key = randomBytes(32).toString('base64');

console.log('# Add the line below to your secrets store / .env (DO NOT commit):');
console.log(`SECRETS_MASTER_KEK=${key}`);
console.log('');
console.log('# This is a 256-bit AES key, base64-encoded.');
console.log('# Rotation: see docs/runbooks/master-kek-rotation.md');
