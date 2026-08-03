#!/usr/bin/env python3
"""Classification over the Claude Code CLI, on a Claude Pro subscription.

    python3 tools/intent-cli.py "office party wear for men under 8k"

There is no API key on this build, and there does not need to be one. `claude`
in headless mode authenticates with the OAuth credentials already on the
machine — the same subscription an interactive session uses — so the concierge
can run a real model without an API key or separate billing.

WHY A PERSISTENT PROCESS AND NOT `claude -p` PER QUERY
------------------------------------------------------
Measured on this machine, opus, same prompt:

    claude -p, one process per query      7.6 – 12.6 s
    one process, stream-json on stdin     3.5 –  7.2 s

Roughly four seconds of every fresh invocation is CLI startup, and a shopper
waiting on a chat panel pays it on every turn. Keeping one process alive pays it
once.

The second reason is better than the first. The process holds a conversation, so
follow-ups resolve against it for free:

    "blue kurta"     -> {intent: browse, cls: Kurta, clr: Blue}
    "make it linen"  -> {intent: refine, cls: Kurta, clr: Blue, mat: Linen}

That is the `refine` intent working as designed, with no history array to
assemble, trim and re-send on every request.

WHAT THIS DOES NOT DO
---------------------
It does not validate. The CLI has no `output_config`, so unlike the API engine
nothing at the transport layer constrains the reply to the schema — and schema
enforcement is the entire grounding argument for this design. `coerce()` in
intent-proxy.py is where that guarantee is rebuilt, and it runs over BOTH
engines' output rather than only this one. Everything here is allowed to return
loose JSON, or prose, or nothing; the caller is responsible for refusing it.

DEPLOYABILITY
-------------
None. Subscription OAuth is for personal interactive use. This is the right
tool for a study running on one laptop and the wrong one for anything serving
real shoppers, which would need an API key and the EngineAPI path.
"""

import json, os, queue, shutil, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
CLONE = os.path.dirname(HERE)

MODEL = os.environ.get('NICOBAR_CLI_MODEL', 'opus')

# One turn's budget. The measured spread is 3.5-7.2s; 20s is loose enough that a
# slow-but-working call is not thrown away, tight enough that a wedged process
# does not hold the panel on "Looking…" until the shopper reloads.
TURN_TIMEOUT = float(os.environ.get('NICOBAR_CLI_TIMEOUT', '20'))

# The process holds ONE transcript, shared by every guest who types into the
# panel. That is acceptable for a local study and wrong past a point: context
# accumulates, cost per turn creeps, and one guest's "make it linen" can reach
# across into the next guest's question. Recycling caps all three.
TURNS_MAX = int(os.environ.get('NICOBAR_CLI_TURNS', '40'))


class CLIUnavailable(RuntimeError):
    """No binary, no auth, or the process could not be started. The caller
    treats this exactly like a network failure: fall through to the next
    engine, and if there is none, ask the shopper a question rather than
    guessing at an answer."""


def available():
    return shutil.which('claude') is not None


class Engine:
    """One `claude` process, fed stream-json on stdin, read line by line off
    stdout. Not reentrant — see the lock in `classify`."""

    def __init__(self, system_prompt, model=MODEL):
        self.system_prompt = system_prompt
        self.model = model
        self.proc = None
        self.turns = 0
        self.lock = threading.Lock()
        self._lines = None
        self._reader = None
        self._stale = False

    # -- lifecycle ---------------------------------------------------------

    def _argv(self):
        return [
            'claude', '-p',
            '--input-format', 'stream-json',
            '--output-format', 'stream-json',
            # stream-json output is rejected without it.
            '--verbose',
            '--model', self.model,
            # A classifier has no business reading files or running commands.
            '--tools', '',
            '--disable-slash-commands',
            '--strict-mcp-config',
            # NOT --bare. That flag restricts auth to ANTHROPIC_API_KEY and
            # apiKeyHelper and never reads OAuth, which is the one credential
            # this build has.
            '--system-prompt', self.system_prompt,
        ]

    def start(self):
        if not available():
            raise CLIUnavailable('the `claude` binary is not on PATH')
        try:
            self.proc = subprocess.Popen(
                self._argv(),
                stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.PIPE, text=True, bufsize=1, cwd=CLONE)
        except OSError as e:
            raise CLIUnavailable(f'could not start claude: {e}')
        self.turns = 0
        # stdout is drained by a thread rather than read inline: a dead child
        # leaves readline() blocking forever, and the timeout below can only be
        # enforced against a queue.
        self._lines = queue.Queue()
        self._reader = threading.Thread(target=self._drain, args=(self.proc, self._lines),
                                        daemon=True)
        self._reader.start()

    @staticmethod
    def _drain(proc, out):
        try:
            for line in proc.stdout:
                out.put(line)
        except Exception:
            pass
        out.put(None)            # sentinel: the process is gone

    def stop(self):
        p, self.proc = self.proc, None
        if not p:
            return
        try:
            if p.stdin and not p.stdin.closed:
                p.stdin.close()
        except Exception:
            pass
        try:
            p.terminate()
            p.wait(timeout=3)
        except Exception:
            try:
                p.kill()
            except Exception:
                pass

    def _alive(self):
        return self.proc is not None and self.proc.poll() is None

    # -- one turn ----------------------------------------------------------

    def stale(self):
        """Mark the transcript as belonging to a finished conversation. The next
        ask() starts a new process rather than continuing it.

        THIS IS NOT AN OPTIMISATION, IT IS A CORRECTNESS FIX, and the harness
        found the need for it. The transcript is what makes "make it linen"
        resolve against "blue kurta" for free — and it does not know where one
        shopper's conversation ends and the next begins. Running rate-intent.py
        over a corpus of independent queries, "something under 3000" came back as
        `intent: refine, cls: Kurta` because an unrelated line four queries
        earlier had mentioned a kurta. In a browser that is one guest inheriting
        another guest's question.

        Called whenever a turn arrives with no history, which is exactly the
        definition of a fresh conversation. Costs one process start per
        conversation, at the turn most likely to be a cache hit anyway."""
        self._stale = True

    def ask(self, text):
        """Send one message, return the assistant's raw reply text.

        Raises CLIUnavailable on anything that is not a reply — a dead process,
        a timeout, a refusal at the transport level. It never raises on ugly
        output, because judging output is the coercer's job."""
        with self.lock:
            if self._alive() and (self._stale or self.turns >= TURNS_MAX):
                self.stop()
            self._stale = False
            if not self._alive():
                self.stop()
                self.start()
            try:
                return self._turn(text)
            except CLIUnavailable:
                # A wedged or exited process must not poison every later turn.
                self.stop()
                raise

    def _turn(self, text):
        msg = {'type': 'user', 'message': {'role': 'user', 'content': text}}
        try:
            self.proc.stdin.write(json.dumps(msg) + '\n')
            self.proc.stdin.flush()
        except (BrokenPipeError, ValueError, OSError) as e:
            raise CLIUnavailable(f'claude closed its input: {e}')

        deadline = time.monotonic() + TURN_TIMEOUT
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                raise CLIUnavailable(f'no reply within {TURN_TIMEOUT:g}s')
            try:
                line = self._lines.get(timeout=left)
            except queue.Empty:
                raise CLIUnavailable(f'no reply within {TURN_TIMEOUT:g}s')
            if line is None:
                err = ''
                try:
                    err = (self.proc.stderr.read() or '')[:300]
                except Exception:
                    pass
                raise CLIUnavailable(f'claude exited{": " + err.strip() if err.strip() else ""}')
            try:
                ev = json.loads(line)
            except json.JSONDecodeError:
                continue                      # a log line, not an event
            if ev.get('type') != 'result':
                continue
            self.turns += 1
            if ev.get('is_error'):
                raise CLIUnavailable(f'claude reported an error: {str(ev.get("result"))[:200]}')
            return str(ev.get('result') or '')


if __name__ == '__main__':
    # A smoke test that exercises the real path, including the multi-turn
    # behaviour that is the reason this engine is persistent.
    sys.path.insert(0, HERE)
    import importlib.util
    spec = importlib.util.spec_from_file_location(
        'intent_proxy', os.path.join(HERE, 'intent-proxy.py'))
    proxy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(proxy)

    qs = sys.argv[1:] or ['blue kurta', 'make it linen',
                          'office party wear for men under 8k']
    eng = Engine(proxy.system_prompt())
    for q in qs:
        t0 = time.time()
        raw = eng.ask(q)
        print(f'[{time.time()-t0:.1f}s] {q!r}')
        print('  raw  ', raw.strip()[:200])
        print('  slots', json.dumps(proxy.coerce(raw), ensure_ascii=False))
    eng.stop()
