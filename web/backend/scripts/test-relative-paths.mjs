#!/usr/bin/env node
/**
 * Integration test for relative path migration.
 * 
 * Tests:
 * 1. toRelativePath / toAbsolutePath helpers
 * 2. Session creation writes relative path to Convex
 * 3. Session restoration reads and resolves relative path
 * 
 * Usage:
 *   CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3232 \
 *   CONVEX_SELF_HOSTED_ADMIN_KEY=<key> \
 *   CONVEX_READ_SOURCE=convex \
 *   node web/backend/scripts/test-relative-paths.mjs
 */

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Set CWD to backend root
process.chdir(path.resolve(__dirname, '..'));

let passed = 0;
let failed = 0;

function assert(condition, description) {
  if (condition) {
    console.log(`  ✅ ${description}`);
    passed++;
  } else {
    console.log(`  ❌ ${description}`);
    failed++;
  }
}

async function main() {
  // Import projectService
  const { projectService } = await import('../services/projectService.js');
  
  const baseDir = projectService.baseOutputDir;
  console.log(`\n📁 baseOutputDir: ${baseDir}\n`);

  // ── Test 1: toRelativePath ──────────────────────────────────────────
  console.log('═══ Test 1: toRelativePath ═══');
  
  const absPath = path.join(baseDir, 'anonymous', 'counter-app-abc123');
  assert(
    projectService.toRelativePath(absPath) === 'anonymous/counter-app-abc123',
    `Absolute → relative: "${projectService.toRelativePath(absPath)}"`
  );
  
  assert(
    projectService.toRelativePath('anonymous/counter-app') === 'anonymous/counter-app',
    `Already relative → unchanged: "${projectService.toRelativePath('anonymous/counter-app')}"`
  );
  
  assert(
    projectService.toRelativePath('') === '',
    `Empty string → empty: "${projectService.toRelativePath('')}"`
  );
  
  assert(
    projectService.toRelativePath(null) === '',
    `Null → empty: "${projectService.toRelativePath(null)}"`
  );

  // ── Test 2: toAbsolutePath ──────────────────────────────────────────
  console.log('\n═══ Test 2: toAbsolutePath ═══');
  
  assert(
    projectService.toAbsolutePath('anonymous/counter-app-abc123') === path.join(baseDir, 'anonymous', 'counter-app-abc123'),
    `Relative → absolute: "${projectService.toAbsolutePath('anonymous/counter-app-abc123')}"`
  );
  
  assert(
    projectService.toAbsolutePath(absPath) === absPath,
    `Already absolute → unchanged: "${projectService.toAbsolutePath(absPath)}"`
  );
  
  assert(
    projectService.toAbsolutePath('') === '',
    `Empty string → empty`
  );

  // ── Test 3: Round-trip ──────────────────────────────────────────────
  console.log('\n═══ Test 3: Round-trip ═══');
  
  const roundTrip = projectService.toAbsolutePath(projectService.toRelativePath(absPath));
  assert(
    roundTrip === absPath,
    `abs→rel→abs matches original: ${roundTrip === absPath}`
  );
  
  const relRoundTrip = projectService.toRelativePath(projectService.toAbsolutePath('user/proj'));
  assert(
    relRoundTrip === 'user/proj',
    `rel→abs→rel matches original: ${relRoundTrip === 'user/proj'}`
  );

  // ── Test 4: Gallery paths ──────────────────────────────────────────
  console.log('\n═══ Test 4: Gallery paths ═══');
  
  const galleryPath = path.join(baseDir, '__gallery__', 'proj123');
  assert(
    projectService.toRelativePath(galleryPath) === '__gallery__/proj123',
    `Gallery path → relative: "${projectService.toRelativePath(galleryPath)}"`
  );
  
  assert(
    projectService.toAbsolutePath('__gallery__/proj123') === galleryPath,
    `Gallery relative → absolute: correct`
  );

  // ── Test 5: Convex integration ─────────────────────────────────────
  console.log('\n═══ Test 5: Convex Integration ═══');
  
  try {
    const { convexQuery, convexMutation } = await import('../lib/convexClient.js');
    // Every sessions.* function is internalMutation/internalQuery, so this
    // maintenance script must go through the internal namespace.
    const { internal: api } = await import('../../convex/_generated/api.js');
    
    const testSessionId = `test-relative-${Date.now()}`;
    const testProjectId = `test-proj-${Date.now()}`;
    const testRelDir = 'anonymous/test-relative-paths-xyz';
    
    // Create session with relative path (as the new code does)
    await convexMutation(api.sessions.create, {
      sessionId: testSessionId,
      userId: 'test',
      projectId: testProjectId,
      projectDir: testRelDir, // Relative path
      model: 'test-model',
      provider: 'test',
      state: 'idle',
      projectType: 'static',
      originalPrompt: 'test prompt',
    });
    
    // Read it back
    const session = await convexQuery(api.sessions.get, { sessionId: testSessionId });
    
    assert(
      session !== null,
      `Session created and retrieved from Convex`
    );
    
    assert(
      session.projectDir === testRelDir,
      `Stored projectDir is relative: "${session.projectDir}"`
    );
    
    assert(
      !session.projectDir.startsWith('/'),
      `projectDir does NOT start with /`
    );
    
    // Simulate what sessionManager.restoreSession does
    const resolved = projectService.toAbsolutePath(session.projectDir);
    assert(
      resolved === path.join(baseDir, testRelDir),
      `Resolved absolute path: "${resolved}"`
    );
    
    assert(
      resolved.startsWith('/'),
      `Resolved path IS absolute (starts with /)`
    );
    
    // Clean up test data
    await convexMutation(api.sessions.remove, { sessionId: testSessionId, userId: 'test' });
    console.log(`  🧹 Cleaned up test session`);
    
  } catch (err) {
    console.log(`  ⚠️  Convex test skipped: ${err.message}`);
  }

  // ── Summary ────────────────────────────────────────────────────────
  console.log(`\n${'═'.repeat(50)}`);
  console.log(`Results: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
  console.log('');
}

main().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
