import { afterAll, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileAt, prefetchPackages } from './market';

describe("a product's index at a release", () => {
  const dir = mkdtempSync(join(tmpdir(), 'market-'));
  const run = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  const large = JSON.stringify({ plugins: [], padding: 'x'.repeat(2 * 1024 * 1024) });
  run('init', '--quiet');
  mkdirSync(join(dir, 'marketplace'));
  writeFileSync(join(dir, 'marketplace', 'automagik.json'), large);
  run('add', '.');
  run('commit', '--quiet', '-m', 'release');
  const commit = run('rev-parse', 'HEAD');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('is read whole when it is larger than 1 MiB', () => {
    expect(fileAt(dir, commit, 'marketplace/automagik.json') === large).toBe(true);
  });

  it('has its manifests fetched together, so that checking hundreds of versions takes seconds', () => {
    writeFileSync(join(dir, 'package.json'), '{"name":"one"}');
    run('add', '.');
    run('commit', '--quiet', '-m', 'manifest');
    const second = run('rev-parse', 'HEAD');
    run('config', 'uploadpack.allowFilter', 'true');
    run('config', 'uploadpack.allowAnySHA1InWant', 'true');
    const clone = join(dir, 'blobless.git');
    run('clone', '--quiet', '--bare', '--filter=blob:none', `file://${dir}`, clone);
    const local = () => {
      try {
        return execFileSync('git', ['show', `${second}:package.json`], { cwd: clone, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } });
      } catch {
        return null;
      }
    };
    expect(local()).toBeNull();
    // The first commit has no package.json and the third does not exist: the check reports those.
    prefetchPackages(clone, [commit, second, '0'.repeat(40)].map((at) => ({ type: 'git', url: `file://${dir}`, commit: at })));
    expect(local()).toBe('{"name":"one"}');
  });

  it('is absent only when the commit has no such file, and a commit that cannot be read is an error', () => {
    expect(fileAt(dir, commit, 'marketplace/other.json')).toBeNull();
    expect(() => fileAt(dir, '0'.repeat(40), 'marketplace/automagik.json')).toThrow();
  });
});
