"""Wishwell laptop helper: a small Windows app.

Runs a local AI model through Ollama to (1) score pool ideas for the gift map, (2) write ideas for interest
words that phones found nothing for, (3) top up thin categories, and (4) a console where you type a request
and review ideas before sending them in. Build the .exe with build.bat (PyInstaller).
"""
import sys
import threading

from PySide6.QtCore import QObject, Qt, QThread, Signal, Slot
from PySide6.QtGui import QFont, QGuiApplication, QIcon
from PySide6.QtWidgets import (QApplication, QCheckBox, QComboBox, QFormLayout, QGroupBox, QHBoxLayout, QHeaderView,
                               QLabel, QLineEdit, QMainWindow, QMessageBox, QPlainTextEdit, QProgressBar, QPushButton,
                               QSpinBox, QTableWidget, QTableWidgetItem, QTabWidget, QVBoxLayout, QWidget)

import helper_core as core


class Job(QObject):
    """Runs fn(job) on a thread. fn may call job.log(), job.prog() and check job.stopped()."""
    logged = Signal(str)
    progressed = Signal(int, int)
    finished = Signal(object)
    failed = Signal(str)

    def __init__(self, fn):
        super().__init__()
        self.fn, self._stop = fn, threading.Event()

    def log(self, t):
        self.logged.emit(t)

    def prog(self, d, t):
        self.progressed.emit(int(d), int(t))

    def stopped(self):
        return self._stop.is_set()

    def stop(self):
        self._stop.set()

    def run(self):
        try:
            self.finished.emit(self.fn(self))
        except Exception as e:  # shown in the window, never a crash
            self.failed.emit(str(e) or e.__class__.__name__)


class Relay(QObject):
    """Lives on the window's thread, so job results touch the window only from there."""

    def __init__(self, parent, log, prog, done, fail, cleanup):
        super().__init__(parent)
        self._log, self._prog, self._done, self._fail, self._cleanup = log, prog, done, fail, cleanup

    @Slot(str)
    def on_log(self, t):
        if self._log:
            self._log(t)

    @Slot(int, int)
    def on_prog(self, d, t):
        if self._prog:
            self._prog(d, t)

    @Slot(object)
    def on_done(self, r):
        self._cleanup()
        if self._done:
            self._done(r)

    @Slot(str)
    def on_fail(self, m):
        self._cleanup()
        if self._fail:
            self._fail(m)


class Main(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Wishwell Helper")
        self.resize(980, 680)
        self.cfg = core.load_config()
        self.threads = []
        tabs = QTabWidget()
        tabs.addTab(self._background_tab(), "Background")
        tabs.addTab(self._console_tab(), "Idea console")
        tabs.addTab(self._settings_tab(), "Settings")
        self.setCentralWidget(tabs)
        self._check_setup()
        if not self.cfg.get("token"):
            tabs.setCurrentIndex(2)

    # ---------- helpers ----------
    def start(self, fn, done=None, log=None, prog=None, fail=None):
        job, th = Job(fn), QThread(self)
        entry = []

        def cleanup():
            th.quit()
            th.wait(2000)
            if entry and entry[0] in self.threads:
                self.threads.remove(entry[0])
        relay = Relay(self, log or self.blog, prog, done, fail or (lambda m: self.blog("Problem: " + m)), cleanup)
        job.moveToThread(th)
        th.started.connect(job.run)
        job.logged.connect(relay.on_log)
        job.progressed.connect(relay.on_prog)
        job.finished.connect(relay.on_done)
        job.failed.connect(relay.on_fail)
        entry.append((job, th, relay))
        self.threads.append(entry[0])
        th.start()
        return job

    def server(self):
        return core.Server(self.cfg.get("server") or core.DEFAULT_SERVER, self.cfg.get("token", ""))

    def model(self):
        return self.model_box.currentData() or core.MODELS[0]["name"]

    def ready(self):
        if not self.cfg.get("token"):
            QMessageBox.information(self, "Wishwell Helper", "Add your server key in Settings first.")
            return False
        if not core.ollama_up():
            QMessageBox.information(self, "Wishwell Helper", "Ollama isn't running. Open Ollama from the Start menu, then try again.")
            return False
        if not core.has_model(self.model()):
            QMessageBox.information(self, "Wishwell Helper", "Download the model first (Settings, Download model).")
            return False
        return True

    # ---------- Background ----------
    def _background_tab(self):
        w = QWidget()
        v = QVBoxLayout(w)
        self.setup_label = QLabel()
        self.setup_label.setWordWrap(True)
        v.addWidget(self.setup_label)
        row = QHBoxLayout()
        self.start_btn, self.stop_btn = QPushButton("Start"), QPushButton("Stop")
        self.stop_btn.setEnabled(False)
        self.start_btn.clicked.connect(self.bg_start)
        self.stop_btn.clicked.connect(self.bg_stop)
        row.addWidget(self.start_btn)
        row.addWidget(self.stop_btn)
        row.addStretch()
        v.addLayout(row)
        self.bar = QProgressBar()
        v.addWidget(self.bar)
        self.stats = QLabel("Scored 0 ideas, added 0 new ideas.")
        v.addWidget(self.stats)
        self.log = QPlainTextEdit(readOnly=True)
        self.log.setFont(QFont("Consolas", 9))
        v.addWidget(self.log, 1)
        return w

    def blog(self, t):
        self.log.appendPlainText(t)

    def bg_start(self):
        if not self.ready():
            return
        model, fill, srv = self.model(), self.fill_box.isChecked(), self.server()

        def fn(job):
            wk = core.Worker(srv, model, fill=fill, log=job.log, progress=job.prog, stop=job.stopped)
            self.worker_stats = wk.stats
            job.log("Started with %s." % model)
            wk.run()
            return wk.stats
        self.bg_job = self.start(fn, done=self.bg_done, prog=self.bg_prog, fail=self.bg_fail)
        self.start_btn.setEnabled(False)
        self.stop_btn.setEnabled(True)

    def bg_prog(self, d, t):
        self.bar.setMaximum(max(t, 1))
        self.bar.setValue(d)
        s = getattr(self, "worker_stats", {})
        self.stats.setText("Scored %d ideas, added %d new ideas (%d not used). Model speed about %s tokens a second."
                           % (s.get("scored", 0), s.get("ideas", 0), s.get("dropped", 0), s.get("tps", 0)))

    def bg_stop(self):
        if getattr(self, "bg_job", None):
            self.bg_job.stop()
            self.blog("Stopping after the current step...")
        self.stop_btn.setEnabled(False)

    def bg_done(self, _):
        self.blog("Stopped.")
        self.bg_prog(self.bar.value(), self.bar.maximum())
        self.start_btn.setEnabled(True)
        self.stop_btn.setEnabled(False)

    def bg_fail(self, m):
        self.blog("Problem: " + m)
        self.bg_done(None)

    # ---------- Idea console ----------
    def _console_tab(self):
        w = QWidget()
        v = QVBoxLayout(w)
        row = QHBoxLayout()
        self.req = QLineEdit(placeholderText="Type a request, like: 20 ideas for teen girls into art under $50")
        self.req.returnPressed.connect(self.c_generate)
        self.gen_btn = QPushButton("Generate")
        self.gen_btn.clicked.connect(self.c_generate)
        row.addWidget(self.req, 1)
        row.addWidget(self.gen_btn)
        v.addLayout(row)
        self.table = QTableWidget(0, 6)
        self.table.setHorizontalHeaderLabels(["Send", "Title", "Category", "Low $", "High $", "Why"])
        h = self.table.horizontalHeader()
        h.setSectionResizeMode(1, QHeaderView.Stretch)
        h.setSectionResizeMode(5, QHeaderView.Stretch)
        v.addWidget(self.table, 1)
        row2 = QHBoxLayout()
        row2.addWidget(QLabel("Tag word:"))
        self.term = QLineEdit(placeholderText="like art")
        self.term.setMaximumWidth(200)
        row2.addWidget(self.term)
        self.check_btn = QPushButton("Check with server")
        self.send_btn = QPushButton("Send checked ideas")
        self.check_btn.clicked.connect(lambda: self.c_send(True))
        self.send_btn.clicked.connect(lambda: self.c_send(False))
        row2.addStretch()
        row2.addWidget(self.check_btn)
        row2.addWidget(self.send_btn)
        v.addLayout(row2)
        self.c_status = QLabel("Ideas you send go into the pool the app picks from. Nothing is sent until you press Send.")
        self.c_status.setWordWrap(True)
        v.addWidget(self.c_status)
        return w

    def c_generate(self):
        text = self.req.text().strip()
        if not text or not self.ready():
            return
        model, srv, n = self.model(), self.server(), core.guess_count(text)
        self.gen_btn.setEnabled(False)
        self.c_status.setText("Thinking up %d ideas with %s..." % (n, model))

        def fn(job):
            titles = []
            try:
                titles = srv.work(map_n=0, gaps=0).get("titles", [])
            except Exception:
                pass
            return core.gen_ideas(model, core.console_messages(text, n, titles), core.CONSOLE_SCHEMA)

        def done(r):
            ideas, term, tps = r
            self.gen_btn.setEnabled(True)
            self.fill_table(ideas)
            self.term.setText(core.clean_term(term))
            self.c_status.setText("%d ideas (%.0f tokens a second). Untick any you don't want, fix anything, then Check or Send." % (len(ideas), tps))

        def fail(m):
            self.gen_btn.setEnabled(True)
            self.c_status.setText("Problem: " + m)
        self.start(fn, done=done, fail=fail, log=lambda t: None)

    def fill_table(self, ideas):
        self.table.setRowCount(0)
        for i in ideas:
            r = self.table.rowCount()
            self.table.insertRow(r)
            box = QTableWidgetItem()
            box.setFlags(Qt.ItemIsUserCheckable | Qt.ItemIsEnabled)
            box.setCheckState(Qt.Checked)
            self.table.setItem(r, 0, box)
            self.table.setItem(r, 1, QTableWidgetItem(i["title"]))
            cat = QComboBox()
            cat.addItems(core.CATS)
            cat.setCurrentText(i["category"])
            self.table.setCellWidget(r, 2, cat)
            for c, k in ((3, "lo"), (4, "hi")):
                self.table.setItem(r, c, QTableWidgetItem(str(i[k])))
            it = QTableWidgetItem(i["why"])
            it.setData(Qt.UserRole, i["search"])
            self.table.setItem(r, 5, it)

    def table_ideas(self):
        out = []
        for r in range(self.table.rowCount()):
            if self.table.item(r, 0).checkState() != Qt.Checked:
                continue
            g = lambda c: (self.table.item(r, c).text() if self.table.item(r, c) else "")
            out.append(core.tidy_idea({"title": g(1), "category": self.table.cellWidget(r, 2).currentText(), "lo": g(3), "hi": g(4),
                                       "why": g(5), "search": self.table.item(r, 5).data(Qt.UserRole) or g(1)}))
        return out

    def c_send(self, dry):
        ideas, term = self.table_ideas(), core.clean_term(self.term.text())
        if not ideas:
            self.c_status.setText("Tick at least one idea.")
            return
        if not term:
            self.c_status.setText("Add a tag word (3 or more letters), like art.")
            return
        if not dry and QMessageBox.question(self, "Send ideas", "Add %d ideas to the Wishwell pool under \"%s\"?" % (len(ideas), term)) != QMessageBox.Yes:
            return
        srv = self.server()
        self.check_btn.setEnabled(False)
        self.send_btn.setEnabled(False)

        def done(r):
            self.check_btn.setEnabled(True)
            self.send_btn.setEnabled(True)
            okt = {i["title"] for i in r.get("ok", [])}
            for row in range(self.table.rowCount()):
                t = self.table.item(row, 1)
                if t and self.table.item(row, 0).checkState() == Qt.Checked:
                    t.setForeground(Qt.darkGreen if t.text() in okt else Qt.red)
            d = {k: v for k, v in (r.get("dropped") or {}).items() if v > 0}
            why = ", ".join("%d %s" % (v, {"brand": "brand names", "adult": "not for 13+", "repeat": "already in the pool",
                                            "price": "no price", "generic": "too generic", "other": "other"}.get(k, k)) for k, v in d.items())
            if dry:
                msg = "%d would be added (green)." % len(okt)
            else:
                msg = "Added %d ideas to the pool." % r.get("saved", 0)
            self.c_status.setText(msg + (" Not used (red): " + why + "." if why else ""))

        def fail(m):
            self.check_btn.setEnabled(True)
            self.send_btn.setEnabled(True)
            self.c_status.setText("Problem: " + m)
        self.start(lambda job: srv.ideas(term, "console", ideas, dry=dry), done=done, fail=fail, log=lambda t: None)

    # ---------- Settings ----------
    def _settings_tab(self):
        w = QWidget()
        v = QVBoxLayout(w)
        g1 = QGroupBox("Wishwell server")
        f = QFormLayout(g1)
        self.url = QLineEdit(self.cfg.get("server") or core.DEFAULT_SERVER)
        self.tok = QLineEdit(self.cfg.get("token", ""))
        self.tok.setEchoMode(QLineEdit.Password)
        krow = QHBoxLayout()
        krow.addWidget(self.tok, 1)
        show = QPushButton("Show")
        show.setCheckable(True)
        show.toggled.connect(lambda on: self.tok.setEchoMode(QLineEdit.Normal if on else QLineEdit.Password))
        mk = QPushButton("Make a new key")
        mk.clicked.connect(self.make_key)
        test = QPushButton("Test connection")
        test.clicked.connect(self.test_conn)
        for b in (show, mk, test):
            krow.addWidget(b)
        f.addRow("Address", self.url)
        f.addRow("Server key", krow)
        v.addWidget(g1)
        g2 = QGroupBox("Local AI model (Ollama)")
        f2 = QFormLayout(g2)
        gpus = core.gpu_info()
        vram = max((m for _, m in gpus), default=0)
        self.gpu_label = QLabel(", ".join("%s, %.1f GB" % (n, m / 1024) for n, m in gpus) or "No NVIDIA GPU found (nvidia-smi didn't answer).")
        f2.addRow("Graphics card", self.gpu_label)
        self.model_box = QComboBox()
        for m in core.MODELS:
            self.model_box.addItem("%s, about %.0f GB download" % (m["label"], m["gb"]), m["name"])
        want = self.cfg.get("model") or core.pick_model(vram or 12288)
        self.model_box.setCurrentIndex(max(0, self.model_box.findData(want)))
        f2.addRow("Model", self.model_box)
        mrow = QHBoxLayout()
        self.pull_btn = QPushButton("Download model")
        self.pull_btn.clicked.connect(self.pull)
        self.speed_btn = QPushButton("Speed test")
        self.speed_btn.clicked.connect(self.speed)
        self.pull_bar = QProgressBar()
        mrow.addWidget(self.pull_btn)
        mrow.addWidget(self.speed_btn)
        mrow.addWidget(self.pull_bar, 1)
        f2.addRow("", mrow)
        self.model_status = QLabel()
        self.model_status.setWordWrap(True)
        f2.addRow("", self.model_status)
        self.fill_box = QCheckBox("Also add ideas to thin categories while running")
        self.fill_box.setChecked(bool(self.cfg.get("fill", True)))
        f2.addRow("", self.fill_box)
        v.addWidget(g2)
        save = QPushButton("Save settings")
        save.clicked.connect(self.save)
        v.addWidget(save, 0, Qt.AlignLeft)
        v.addStretch()
        return w

    def save(self):
        self.cfg.update(server=self.url.text().strip() or core.DEFAULT_SERVER, token=self.tok.text().strip(),
                        model=self.model(), fill=self.fill_box.isChecked())
        core.save_config(self.cfg)
        self._check_setup()
        self.model_status.setText("Saved.")

    def make_key(self):
        if self.tok.text() and QMessageBox.question(self, "New key", "Replace the current key? The old one stops working once you update Cloudflare.") != QMessageBox.Yes:
            return
        self.tok.setText(core.new_token())
        QGuiApplication.clipboard().setText(self.tok.text())
        self.save()
        QMessageBox.information(self, "New key copied", "A new key is copied to your clipboard and saved here.\n\n"
                                "In the Cloudflare dashboard, open Workers, then wishwell-ai-ideas, then Settings, then Variables and Secrets. "
                                "Add a Secret named NODE_TOKEN and paste the key as its value, then Deploy.\n\nDon't put this key anywhere else.")

    def test_conn(self):
        self.save()
        srv = self.server()
        self.model_status.setText("Checking the server...")
        self.start(lambda job: srv.hello(), done=lambda r: self.model_status.setText("Connected to the Wishwell server."),
                   fail=lambda m: self.model_status.setText(m), log=lambda t: None)

    def pull(self):
        if not core.ollama_up():
            self.model_status.setText("Ollama isn't running. Install it from ollama.com, open it, then try again.")
            return
        name = self.model()
        self.pull_btn.setEnabled(False)
        self.model_status.setText("Downloading %s..." % name)

        def fn(job):
            return core.pull_model(name, progress=lambda f, s: job.prog(int((f or 0) * 1000), 1000), stop=job.stopped)

        def done(_):
            self.pull_btn.setEnabled(True)
            self.pull_bar.setValue(1000)
            self.model_status.setText("%s is ready." % name)
            self._check_setup()

        def fail(m):
            self.pull_btn.setEnabled(True)
            self.model_status.setText("Download stopped: " + m)
        self.pull_bar.setMaximum(1000)
        self.start(fn, done=done, fail=fail, prog=lambda d, t: self.pull_bar.setValue(d), log=lambda t: None)

    def speed(self):
        if not core.ollama_up() or not core.has_model(self.model()):
            self.model_status.setText("Download the model first.")
            return
        name = self.model()
        self.speed_btn.setEnabled(False)
        self.model_status.setText("Writing 10 test ideas with %s (the first run also loads the model)..." % name)

        def fn(job):
            import time
            t = time.time()
            ideas, _, tps = core.gen_ideas(name, core.gap_messages("board games", 10, []))
            return len(ideas), tps, time.time() - t

        def done(r):
            self.speed_btn.setEnabled(True)
            self.model_status.setText("%s: %d ideas in %.0f seconds, about %.0f tokens a second." % (name, r[0], r[2], r[1]))

        def fail(m):
            self.speed_btn.setEnabled(True)
            self.model_status.setText("Speed test failed: " + m)
        self.start(fn, done=done, fail=fail, log=lambda t: None)

    def _check_setup(self):
        miss = []
        if not self.cfg.get("token"):
            miss.append("add a server key in Settings")
        if not core.ollama_up():
            miss.append("open Ollama")
        elif not core.has_model(self.model()):
            miss.append("download the model in Settings")
        self.setup_label.setText("Before you start: " + ", ".join(miss) + "." if miss else
                                 "Ready. Start runs in the background until you press Stop. Keep the laptop plugged in.")

    def closeEvent(self, e):
        for job, th, _ in list(self.threads):
            job.stop()
            th.quit()
            th.wait(3000)
        e.accept()


def main():
    app = QApplication(sys.argv)
    app.setApplicationName("Wishwell Helper")
    import os
    ico = os.path.join(getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__))), "icon.ico")
    if os.path.exists(ico):
        app.setWindowIcon(QIcon(ico))
    win = Main()
    win.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
