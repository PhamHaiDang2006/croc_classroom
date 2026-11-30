import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { attentionItems, StudentAttention } from './StudentAttention.js';
import type {
  AppSettings,
  CrocApi,
  IpcResult,
  LecturerAssignment,
  LecturerAssignmentDetail,
  MonitoredAccount,
  MonitoredTransfer,
  OperatorMonitorResponse,
  PayloadSelection,
  Receipt,
  SessionState,
  Student,
  StudentAssignmentDetail,
  StudentAssignmentView,
  SubmissionRowView,
  TransferEvent,
} from "@croc-classroom/shared";

const date = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("vi-VN", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(value))
    : "Không có hạn nộp";
const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;
const phases: Record<TransferEvent["phase"], string> = {
  preparing: "Đang chuẩn bị",
  queued: "Đang xếp hàng",
  waiting_source: "Đang chờ nguồn phát",
  transferring: "Đang truyền file",
  verifying: "Đang xác minh file",
  succeeded: "Hoàn tất",
  failed: "Truyền file thất bại",
  cancelled: "Đã huỷ",
  timeout: "Hết thời gian truyền",
};
const terminal = (event: TransferEvent) =>
  ["succeeded", "failed", "cancelled", "timeout"].includes(event.phase);
async function unwrap<T>(promise: Promise<IpcResult<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

const iconPaths = {
  assignments: "M3 4h6a4 4 0 0 1 3 1.5A4 4 0 0 1 15 4h6v15h-6a4 4 0 0 0-3 1.5A4 4 0 0 0 9 19H3z M12 6v14",
  students: "M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2 M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M16 4a3.5 3.5 0 0 1 0 7 M21 21v-2a4 4 0 0 0-3-3.9",
  settings: "M3 7h4m6 0h8 M3 17h10m6 0h2 M13 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M19 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  copy: "M8 8h12v13H8z M16 5V3H4v13h1",
};

function Icon({ name }: { name: keyof typeof iconPaths }) {
  return <svg className="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]} /></svg>;
}

function Mark() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6 10h15l5 5-5 5H9l-3 4V10Z"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path d="M10 14h9m-9 4h5" stroke="currentColor" strokeWidth="2" />
      <circle cx="22" cy="11" r="2" fill="currentColor" />
    </svg>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} onCancel={(event) => { event.preventDefault(); close(); }} aria-label={title}>
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button onClick={close} aria-label="Đóng hộp thoại">
          Đóng
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function App({ api, demo }: { api: CrocApi; demo: boolean }) {
  const [session, setSession] = useState<SessionState | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    unwrap(api.invoke("session.get"))
      .then((value) => {
        if (active) setSession(value);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    const stop = api.on("session", () =>
      setSession({ user: null, serverUrl: session?.serverUrl ?? "" }),
    );
    return () => {
      active = false;
      stop();
    };
  }, [api]);
  return (
    <>
      {demo && (
        <aside className="demo-bar">
          <span>Bản xem thử · dữ liệu mẫu, không truyền file thật</span>
          <nav aria-label="Vai trò xem thử">
            <a href="?role=lecturer">Giảng viên</a>
            <a href="?role=student">Sinh viên</a>
            <a href="?role=login">Đăng nhập</a>
          </nav>
        </aside>
      )}
      {error ? (
        <main className="unavailable" role="alert">
          {error}
          <button onClick={() => window.location.reload()}>Thử lại</button>
        </main>
      ) : !session ? (
        <main className="unavailable" role="status">
          Đang mở lớp học…
        </main>
      ) : session.user ? (
        session.user.role === 'operator' ? (
          <OperatorDashboard key={session.user.id} api={api} user={session.user} />
        ) : (
          <Workspace
            key={session.user.id}
            api={api}
            session={session}
            demo={demo}
          />
        )
      ) : (
        <Login api={api} demo={demo} onLogin={setSession} />
      )}
    </>
  );
}

function Login({
  api,
  demo,
  onLogin,
}: {
  api: CrocApi;
  demo: boolean;
  onLogin: (value: SessionState) => void;
}) {
  const [role, setRole] = useState<"lecturer" | "student" | "operator">("lecturer");
  const [activate, setActivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const data = new FormData(e.currentTarget);
    const value = (key: string) => String(data.get(key) ?? "");
    try {
      onLogin(
        await unwrap(
          activate
            ? api.invoke("session.activate", {
                serverUrl: value("server"),
                request: {
                  mssv: value("account"),
                  activationCode: value("code"),
                  newPassword: value("password"),
                },
              })
            : api.invoke("session.login", {
                serverUrl: value("server"),
                credentials:
                  role !== "student"
                    ? {
                        role,
                        username: value("account"),
                        password: value("password"),
                      }
                    : {
                        role,
                        mssv: value("account"),
                        password: value("password"),
                      },
              }),
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-layout">
      <section className="folder-cover">
        <a className="brand" href="./">
          <Mark />
          croc<span>classroom</span>
        </a>
        <div className="cover-imprint" aria-hidden="true"><Mark /></div>
        <h1>Sổ giao bài</h1>
        <p>Giảng viên phát đề bằng mã bài. Sinh viên nhận tệp và giữ biên nhận sau mỗi lần nộp.</p>
      </section>
      <section className="login-card">
        <h2>{activate ? "Kích hoạt tài khoản" : "Đăng nhập lớp học"}</h2>
        <div className="tabs">
          <button
            aria-pressed={role === "lecturer"}
            onClick={() => {
              setRole("lecturer");
              setActivate(false);
            }}
          >
            Giảng viên
          </button>
          <button
            aria-pressed={role === "student"}
            onClick={() => setRole("student")}
          >
            Sinh viên
          </button>
          <button
            aria-pressed={role === "operator"}
            onClick={() => {
              setRole("operator");
              setActivate(false);
            }}
          >
            Vận hành
          </button>
        </div>
        <form onSubmit={submit}>
          <label>
            Địa chỉ máy chủ
            <input
              aria-describedby="server-help"
              name="server"
              type="url"
              required
              defaultValue={demo ? "https://croc-classroom.example.test" : ""}
              placeholder="https://lop-hoc.example.com"
            />
            <small id="server-help">{demo ? "Bản xem thử đã điền sẵn địa chỉ mẫu." : "Nhập địa chỉ máy chủ lớp do người quản trị cung cấp."}</small>
          </label>
          <label>
            {role === "student" ? "Mã số sinh viên" : "Tên đăng nhập"}
            <input name="account" autoComplete="username" required />
          </label>
          {activate && (
            <label>
              Mã kích hoạt
              <input name="code" required />
            </label>
          )}
          <label>
            Mật khẩu
            <input
              name="password"
              type="password"
              minLength={8}
              autoComplete={activate ? "new-password" : "current-password"}
              required
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Đang kết nối…" : activate ? "Kích hoạt" : "Đăng nhập"}
          </button>
        </form>
        {role === "student" && (
          <button
            className="text-button"
            onClick={() => setActivate(!activate)}
          >
            {activate
              ? "Đã có tài khoản? Đăng nhập"
              : "Lần đầu sử dụng? Kích hoạt tài khoản"}
          </button>
        )}
        {demo && (
          <p className="hint">
            Tài khoản mẫu:{" "}
            {role === "lecturer"
              ? role === "lecturer"
                ? "giangvien / matkhau-gv-123"
                : "dùng tài khoản vận hành do quản trị viên cấp"
              : "20210001 / matkhau-sv-123"}
            .
          </p>
        )}
      </section>
    </main>
  );
}

function OperatorDashboard({
  api,
  user,
}: {
  api: CrocApi;
  user: Extract<NonNullable<SessionState['user']>, { role: 'operator' }>;
}) {
  const [report, setReport] = useState<OperatorMonitorResponse | null>(null);
  const [historyRows, setHistoryRows] = useState<MonitoredTransfer[]>([]);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const value = await unwrap(api.invoke('operator.monitor', { historyOffset }));
      setReport(value);
      setHistoryRows((previous) => {
        const rows = historyOffset === 0 ? [] : previous;
        const merged = new Map(rows.map((row) => [row.ticketId, row]));
        for (const row of value.history) merged.set(row.ticketId, row);
        return [...merged.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      });
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, historyOffset]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  return (
    <div className="app-shell">
      <header className="masthead">
        <a className="brand" href="./"><Mark />croc<span>classroom</span></a>
        <nav className="side-nav" aria-label="Điều hướng chính">
          <span>Giám sát máy chủ</span>
        </nav>
        <div className="account-bar">
          <div className="profile">
            <span className="avatar">{user.fullName.slice(0, 1)}</span>
            <div><strong>{user.fullName}</strong><small>Tài khoản vận hành</small></div>
          </div>
          <button className="text-button" onClick={() => void unwrap(api.invoke('session.logout'))}>
            Đăng xuất
          </button>
        </div>
      </header>
      <main className="main">
        <div className="page-body">
          <header className="page-heading">
            <div>
              <h1>Giám sát máy chủ</h1>
              <p>Đang làm mới mỗi 5 giây · Lịch sử lưu 7 ngày</p>
            </div>
            <button onClick={() => void refresh()}>Cập nhật ngay</button>
          </header>
          {error && <div className="notice error" role="alert">{error}</div>}
          {loading && !report ? <p role="status">Đang tải dữ liệu giám sát…</p> : report ? (
            <>
              <section className="monitor-summary" aria-label="Tổng quan tài khoản và phiên truyền">
                <article className="surface"><span>Giảng viên</span><strong>{report.lecturers.length}</strong></article>
                <article className="surface"><span>Sinh viên</span><strong>{report.students.length}</strong></article>
                <article className="surface"><span>Phiên đang chạy</span><strong>{report.activeTransfers.length}</strong></article>
                <article className="surface"><span>Cập nhật lúc</span><strong>{new Date(report.serverTime).toLocaleTimeString('vi-VN')}</strong></article>
              </section>
              <MonitorAccounts accounts={[...report.lecturers, ...report.students]} />
              <MonitorTransfers title="Phiên đang chạy" rows={report.activeTransfers} />
              <MonitorTransfers title="Lịch sử truyền file" rows={historyRows} />
              {report.hasMoreHistory && (
                <button onClick={() => setHistoryOffset(report.historyOffset + report.history.length)}>
                  Tải các phiên cũ hơn
                </button>
              )}
              <p className="monitor-privacy">
                IP hiển thị là địa chỉ mà server quan sát được trên HTTP/WebSocket, không khẳng định
                đó là IP đầu cuối của kết nối Croc qua relay. Nội dung và tên file không được ghi vào
                lịch sử giám sát.
              </p>
            </>
          ) : null}
        </div>
      </main>
    </div>
  );
}

function MonitorAccounts({ accounts }: { accounts: MonitoredAccount[] }) {
  return (
    <section className="surface monitor-section">
      <h2>Tài khoản giảng viên và sinh viên</h2>
      <div className="monitor-table-wrap">
        <table className="monitor-table">
          <thead><tr><th>Vai trò</th><th>Tài khoản</th><th>Họ tên</th><th>Lớp</th><th>Trạng thái</th><th>Hoạt động gần nhất</th></tr></thead>
          <tbody>{accounts.map((account) => (
            <tr key={account.id}>
              <td>{account.role === 'lecturer' ? 'Giảng viên' : 'Sinh viên'}</td>
              <td>{account.username ?? account.mssv}</td>
              <td>{account.fullName}</td>
              <td>{account.classLabel ?? '—'}</td>
              <td>{account.disabled ? 'Đã vô hiệu hóa' : account.activated ? 'Đã kích hoạt' : 'Chưa kích hoạt'}</td>
              <td>{account.lastSeenAt ? date(account.lastSeenAt) : 'Chưa đăng nhập'}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {accounts.length === 0 && <p>Chưa có tài khoản để hiển thị.</p>}
    </section>
  );
}

const transferKindLabel: Record<MonitoredTransfer['kind'], string> = {
  gv_tai_len: 'Giảng viên tải đề lên',
  phat_de: 'Sinh viên nhận đề',
  nop_bai: 'Sinh viên nộp bài',
  gv_thu_bai: 'Giảng viên thu bài',
};
const transferStatusLabel: Record<MonitoredTransfer['status'], string> = {
  cho: 'Đang chờ',
  dang_chay: 'Đang chạy',
  xong: 'Hoàn tất',
  loi: 'Lỗi',
  het_han: 'Hết hạn',
  huy: 'Đã hủy',
};
function formatDuration(ms: number | null) {
  if (ms === null) return '—';
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)} phút ${seconds % 60} giây`;
}
function formatRate(bytesPerSecond: number | null) {
  if (bytesPerSecond === null) return '—';
  return `${size(bytesPerSecond)}/giây`;
}
function observedIp(ip: string | null, source: string | null) {
  return ip ? `${ip} (${source === 'websocket' ? 'WS' : 'HTTP'})` : 'Không ghi nhận';
}
function MonitorTransfers({ title, rows }: { title: string; rows: MonitoredTransfer[] }) {
  return (
    <section className="surface monitor-section">
      <h2>{title} <small>({rows.length})</small></h2>
      {rows.length === 0 ? <p>Không có phiên.</p> : (
        <div className="monitor-table-wrap">
          <table className="monitor-table">
            <thead><tr><th>Thời gian</th><th>Loại / bài</th><th>Gửi → nhận</th><th>Đường truyền</th><th>Trạng thái</th><th>Dung lượng</th><th>Thời lượng</th><th>Tốc độ TB</th><th>IP quan sát được</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.ticketId}>
                <td>{date(row.startedAt ?? row.createdAt)}</td>
                <td>{transferKindLabel[row.kind]}<small>{row.assignmentTitle}</small></td>
                <td>{row.senderLabel} → {row.receiverLabel}</td>
                <td>{row.route === 'peer' ? 'Peer' : 'VPS/relay'}</td>
                <td>{transferStatusLabel[row.status]}{row.failureReason ? ` · ${row.failureReason}` : ''}</td>
                <td>{row.transferredBytes === null ? `Dự kiến ${size(row.expectedBytes)}` : size(row.transferredBytes)}</td>
                <td>{formatDuration(row.durationMs)}</td>
                <td>{formatRate(row.averageBytesPerSecond)}{row.bytesSource === 'manifest' ? ' (ước tính)' : ''}</td>
                <td>
                  Gửi: {observedIp(row.senderObservedIp, row.senderIpSource)}<br />
                  Nhận: {observedIp(row.receiverObservedIp, row.receiverIpSource)}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Workspace({
  api,
  session,
  demo,
}: {
  api: CrocApi;
  session: SessionState;
  demo: boolean;
}) {
  const lecturer = session.user!.role === "lecturer";
  const [page, setPage] = useState<"assignments" | "attention" | "students" | "settings">(
    "assignments",
  );
  const [assignments, setAssignments] = useState<LecturerAssignment[]>([]);
  const [studentAssignments, setStudentAssignments] = useState<
    StudentAssignmentView[]
  >([]);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<
    LecturerAssignmentDetail | StudentAssignmentDetail | null
  >(null);
  const [rows, setRows] = useState<SubmissionRowView[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [cryptoStatus, setCryptoStatus] = useState<{ fingerprint: string | null; recoveryRequired: boolean } | null>(null);
  const [cryptoRoster, setCryptoRoster] = useState<{ userId: string; mssv: string; fullName: string; fingerprint: string }[]>([]);
  const [recoveryPhrase, setRecoveryPhrase] = useState<string | null>(null);
  const [importPhrase, setImportPhrase] = useState("");
  const [transfers, setTransfers] = useState<Record<string, TransferEvent>>({});
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] = useState("connecting");
  const [modal, setModal] = useState<
    "create" | "delete" | "import" | "deadline" | "cache" | "crypto-import" | null
  >(null);
  const [selection, setSelection] = useState<PayloadSelection | null>(null);
  const [review, setReview] = useState<{ id: string; payload: PayloadSelection; previous: number } | null>(null);
  const submitting = useRef(false);
  const [search, setSearch] = useState("");
  const generation = useRef(0);
  const listGeneration = useRef(0);

  const refresh = useCallback(async () => {
    const generation = ++listGeneration.current;
    if (lecturer) {
      const items = await unwrap(api.invoke("assignments.list"));
      if (generation === listGeneration.current) setAssignments(items);
    } else {
      const items = await unwrap(api.invoke("student.listAssignments"));
      if (generation === listGeneration.current) setStudentAssignments(items);
    }
  }, [api, lecturer]);
  useEffect(() => {
    refresh()
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
    const stops = [
      api.on("transfer", (event) => {
        setTransfers((old) => ({ ...old, [event.operationId]: event }));
        if (terminal(event))
          void refresh().catch((e: Error) => setError(e.message));
      }),
      api.on("assignment", () => {
        void refresh().catch((e: Error) => setError(e.message));
      }),
      api.on("connection", (event) => setConnection(event.server)),
    ];
    return () => stops.forEach((stop) => stop());
  }, [api, refresh]);
  useEffect(() => {
    if (page !== 'attention') return;
    const reload = () => { void refresh().catch((e: Error) => setError(e.message)); };
    const timer = setInterval(reload, 60_000);
    window.addEventListener('focus', reload);
    return () => { clearInterval(timer); window.removeEventListener('focus', reload); };
  }, [page, refresh]);
  useEffect(() => {
    const list = lecturer ? assignments : studentAssignments;
    if (!list.some((a) => a.id === selected)) setSelected(list[0]?.id ?? "");
  }, [assignments, studentAssignments, lecturer, selected]);
  useEffect(() => {
    const current = ++generation.current;
    setDetail(null);
    setReceipt(null);
    setRows([]);
    if (!selected) return;
    const load = async () => {
      const value = lecturer
        ? await unwrap(
            api.invoke("assignments.get", { assignmentId: selected }),
          )
        : await unwrap(
            api.invoke("student.getAssignment", { assignmentId: selected }),
          );
      if (generation.current !== current) return;
      setDetail(value);
      if (lecturer) {
        const submissions = await unwrap(
          api.invoke("submissions.list", { assignmentId: selected }),
        );
        if (generation.current === current) setRows(submissions);
      } else {
        const latest = await unwrap(
          api.invoke("student.getReceipt", { assignmentId: selected }),
        );
        if (generation.current === current) setReceipt(latest);
      }
    };
    void load().catch((e: Error) => {
      if (generation.current === current) setError(e.message);
    });
    return () => {
      generation.current++;
    };
  }, [api, selected, lecturer, assignments, studentAssignments]);
  useEffect(() => { setSelection(null); }, [selected]);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function navigate(next: typeof page) {
    setPage(next);
    setSearch("");
    await run(async () => {
      if (next === "attention") await refresh();
      if (next === "students")
        setStudents(await unwrap(api.invoke("students.list")));
      if (next === "settings") {
        setSettings(await unwrap(api.invoke("settings.get")));
        setCryptoStatus(await unwrap(api.invoke("crypto.status")));
      }
    });
  }
  const latestTransfer = Object.values(transfers)
    .filter((event) => event.assignmentId === selected)
    .at(-1);
  const transferring = !!latestTransfer && !terminal(latestTransfer);
  const list = lecturer ? assignments : studentAssignments;
  const filtered = list.filter((a) =>
    a.title.toLocaleLowerCase("vi").includes(search.toLocaleLowerCase("vi")),
  );
  const currentStudent = studentAssignments.find((a) => a.id === selected);
  const attention = lecturer ? [] : attentionItems(studentAssignments, Object.values(transfers));
  const reviewed = review && studentAssignments.find(a => a.id === review.id);
  function openAssignment(id: string) {
    setSelected(id);
    setPage('assignments');
    setSearch('');
  }
  async function retryAttention({ assignment, failure }: (typeof attention)[number]) {
    if (!failure) return;
    const previousSelection = assignment.id === selected ? selection : null;
    openAssignment(assignment.id);
    await run(async () => {
      if (failure.kind === 'fetch') {
        const job = await unwrap(api.invoke('student.fetch', { assignmentId: assignment.id }));
        track(job.operationId, assignment.id, 'fetch', assignment.totalSize);
      } else if (previousSelection) {
        setReview({ id: assignment.id, payload: previousSelection, previous: assignment.latestReceipt?.version ?? 0 });
      } else {
        // The assignment page offers both pickers; a folder-only dialog here grabbed whole folders.
        setMessage('Chọn file hoặc thư mục bài làm để nộp lại.');
      }
    });
  }
  async function confirmSubmission() {
    if (!review || !reviewed || submitting.current) return;
    submitting.current = true;
    try {
      await run(async () => {
        const live = await unwrap(api.invoke('student.getAssignment', { assignmentId: review.id }));
        const previous = live.latestReceipt?.version ?? 0;
        if (previous !== review.previous) {
          setReview({ ...review, previous });
          setError('Phiên bản trên máy chủ đã thay đổi. Hãy kiểm tra lại trước khi gửi.');
          return;
        }
        const result = await unwrap(api.invoke('student.submit', {
          assignmentId: review.id, selectionId: review.payload.selectionId,
        }));
        track(result.operationId, review.id, 'submit', review.payload.totalSize);
        setReview(null);
      });
    } finally { submitting.current = false; }
  }
  const published =
    detail && "status" in detail && detail.status === "da_phat_hanh";
  // A folder picker returns the folder it is showing when the user clicks a file, so
  // single files need their own picker.
  const pick = (mode: "files" | "directory") =>
    run(async () => {
      const picked = await unwrap(api.invoke("dialog.pickPayload", { mode }));
      if (picked) setSelection(picked);
    });
  function track(operationId: string, assignmentId: string, kind: TransferEvent['kind'], bytesTotal: number) {
    setTransfers((old) => old[operationId] ? old : { ...old, [operationId]: {
      operationId, assignmentId, kind, bytesTotal, bytesDone: 0, phase: 'preparing', at: new Date().toISOString(),
    } });
  }
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    await run(async () => {
      if (!selection) throw new Error("Hãy chọn bộ file đề bài trước.");
      const verifiedFingerprints = cryptoRoster.map((student) => ({
        userId: student.userId,
        fingerprint: String(data.get(`fingerprint-${student.userId}`) ?? "").trim().toLowerCase(),
      }));
      const deadline = String(data.get("deadline") ?? "");
      const result = await unwrap(
        api.invoke("assignments.create", {
          title: String(data.get("title")),
          description: String(data.get("description")),
          deadlineAt: deadline ? new Date(deadline).toISOString() : null,
          selectionId: selection.selectionId,
          verifiedFingerprints,
        }),
      );
      track(result.operationId, result.assignment.id, 'upload', result.assignment.totalSize);
      await refresh();
      setSelected(result.assignment.id);
      setModal(null);
    });
  }
  return (
    <div className="app-shell">
      <header className="masthead">
        <a className="brand" href="./">
          <Mark />
          croc<span>classroom</span>
        </a>
        <nav className="side-nav" aria-label="Điều hướng chính">
          <button
            aria-current={page === "assignments" ? "page" : undefined}
            onClick={() => void navigate("assignments")}
          >
            <Icon name="assignments" />Bài tập
            <span className="nav-count">{list.length}</span>
          </button>
          {!lecturer && <button aria-current={page === 'attention' ? 'page' : undefined}
            onClick={() => void navigate('attention')}>Cần chú ý <span className="nav-count">{attention.length}</span></button>}
          {lecturer && (
            <button
              aria-current={page === "students" ? "page" : undefined}
              onClick={() => void navigate("students")}
            >
              <Icon name="students" />Sinh viên
            </button>
          )}
          <button
            aria-current={page === "settings" ? "page" : undefined}
            onClick={() => void navigate("settings")}
          >
            <Icon name="settings" />Cài đặt
          </button>
        </nav>
        <div className="account-bar">
          <div className="connection">
            <span className="connection-dot" data-state={demo ? "demo" : connection} />
            {demo
              ? "Không gian xem thử"
              : connection === "online"
                ? "Đã kết nối máy chủ"
                : connection === "offline"
                  ? "Mất kết nối máy chủ"
                  : "Đang kết nối máy chủ"}
          </div>
          <div className="profile">
            <span className="avatar">
              {session.user!.fullName.split(" ").at(-1)?.slice(0, 1)}
            </span>
            <div>
              <strong>{session.user!.fullName}</strong>
              <small>{lecturer ? "Giảng viên" : "Sinh viên"}</small>
            </div>
          </div>
          <button
            className="text-button"
            onClick={() =>
              void run(async () => {
                await unwrap(api.invoke("session.logout"));
              })
            }
          >
            Đăng xuất
          </button>
        </div>
      </header>
      <main className="main">
        <div className="page-body">
          <header className="page-heading">
            <div>
              <h1>
                {page === "assignments"
                  ? lecturer
                    ? "Sổ giao bài"
                    : "Sổ bài tập"
                  : page === "attention" ? "Cần chú ý" : page === "students"
                    ? "Sinh viên trong lớp"
                    : "Cài đặt ứng dụng"}
              </h1>

            </div>
            {page === "assignments" && lecturer && (
              <button
                className="primary"
                onClick={() => {
                  setSelection(null);
                  setModal("create");
                  if (!demo) void run(async () => {
                    setCryptoRoster((await unwrap(api.invoke("crypto.roster"))).students);
                  });
                }}
              >
                + Tạo bài tập
              </button>
            )}
            {page === "students" && (
              <button className="primary" onClick={() => setModal("import")}>
                Nhập danh sách CSV
              </button>
            )}
          </header>
          {error && !review && (
            <div className="notice error" role="alert">
              {error}
              <button
                onClick={() => setError("")}
                aria-label="Đóng thông báo lỗi"
              >
                Đóng
              </button>
            </div>
          )}
          {message && (
            <div className="notice" role="status">
              {message}
            </div>
          )}
          {page === "attention" && !lecturer && <StudentAttention items={attention} busy={busy} loading={loading}
            failed={!!error} open={openAssignment} retry={item => void retryAttention(item)} formatDate={date} />}
          {page === "assignments" && (
            <>
              {!lecturer && (
                <form
                  className="join-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const codePhrase = String(
                      new FormData(e.currentTarget).get("code"),
                    );
                    const expectedFingerprint = String(new FormData(e.currentTarget).get("fingerprint")).trim().toLowerCase();
                    void run(async () => {
                      const joined = await unwrap(
                        api.invoke("student.join", { codePhrase, expectedFingerprint }),
                      );
                      await refresh();
                      setSelected(joined.id);
                    });
                  }}
                >
                  <label htmlFor="join-code">Mã bài từ giảng viên</label>
                  <input
                    id="join-code"
                    name="code"
                    placeholder="Ví dụ: sao-mai-xanh-042"
                    required
                  />
                  <label htmlFor="join-fingerprint">Fingerprint giảng viên (xác minh qua kênh độc lập)</label>
                  <input
                    id="join-fingerprint"
                    name="fingerprint"
                    minLength={64}
                    maxLength={64}
                    pattern="[0-9a-fA-F]{64}"
                    placeholder="64 ký tự hex do giảng viên cung cấp"
                    required
                  />
                  <button disabled={busy} className={!detail ? "primary" : ""}>
                    Tham gia bài
                  </button>
                  {demo && <small>Mã mẫu: sao-mai-xanh-042</small>}
                </form>
              )}
              <div className="work-grid">
                <section
                  className="assignment-list"
                  aria-label="Danh sách bài tập"
                >
                  <div className="section-label">
                    <h2>Bài tập của {lecturer ? "lớp" : "bạn"}</h2>
                    <span>{list.length} bài</span>
                  </div>
                  <label className="search">
                    <span className="sr-only">Tìm bài tập</span>
                    <input
                      placeholder="Tìm theo tên bài…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                  {loading ? (
                    <p role="status">Đang tải bài tập…</p>
                  ) : filtered.length === 0 ? (
                    <div className="empty">
                      <h3>
                        {list.length ? "Không tìm thấy bài" : "Chưa có bài tập"}
                      </h3>
                      <p>
                        {list.length
                          ? "Thử một tên bài khác."
                          : lecturer
                            ? "Tạo bài đầu tiên để bắt đầu giao đề."
                            : "Nhập mã được giảng viên chia sẻ để bắt đầu."}
                      </p>
                    </div>
                  ) : (
                    filtered.map((a) => (
                      <button
                        className={`assignment-item ${a.id === selected ? "selected" : ""}`}
                        key={a.id}
                        onClick={() => setSelected(a.id)}
                        aria-pressed={a.id === selected}
                      >
                        <div className="assignment-state">
                          <span>
                            {"status" in a
                              ? a.status === "da_phat_hanh"
                                ? "Đã phát hành"
                                : "Chờ tải đề"
                              : a.latestReceipt
                                ? "Đã nộp bài"
                                : "Đang làm"}
                          </span>
                        </div>
                        <h3>{a.title}</h3>
                        <p>
                          {a.fileCount} file · {size(a.totalSize)}
                        </p>
                        <div className="item-footer">
                          <span>
                            {a.deadlineAt
                              ? `Hạn ${new Date(a.deadlineAt).toLocaleDateString("vi-VN")}`
                              : "Chưa đặt hạn"}
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </section>
                <section className="detail" aria-label="Chi tiết bài tập">
                  {!detail ? (
                    <div className="empty detail-empty">
                      <h2>
                        {selected
                          ? "Đang mở bài tập…"
                          : "Chọn bài tập"}
                      </h2>
                      <p>
                        {selected
                          ? "Đang lấy thông tin từ lớp học."
                          : lecturer
                            ? "Mở bài trong danh sách để xem mã giao đề và bài nộp của lớp."
                            : "Mở bài trong danh sách để nhận đề, nộp bài hoặc xem biên nhận."}
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="detail-title">
                        <div className="folio-mark" aria-hidden="true"><Mark /></div>
                        <span>
                          Bài tập /{" "}
                          {lecturer
                            ? published
                              ? "Đã phát hành"
                              : "Đang chuẩn bị"
                            : "Đã tham gia"}
                        </span>
                        <h2>{detail.title}</h2>
                        <p>
                          {detail.description ||
                            "Chưa có mô tả cho bài tập này."}
                        </p>
                      </div>
                      {lecturer ? (
                        <section
                          className={`code-panel ${!published ? "unpublished" : ""}`}
                        >
                          <div>
                            <p>
                              {published
                                ? "Mã giao bài cho cả lớp"
                                : "Đề bài chưa sẵn sàng"}
                            </p>
                            <strong>
                              {published && "codePhrase" in detail
                                ? detail.codePhrase
                                : "Chờ xác minh file"}
                            </strong>
                            <p>
                              {published
                                ? "Sinh viên nhập mã này để nhận đúng bộ đề."
                                : "Mã sẽ xuất hiện sau khi máy chủ nhận và xác minh đề."}
                            </p>
                          </div>
                          {published && "codePhrase" in detail && (
                            <button
                              onClick={() =>
                                void run(async () => {
                                  await navigator.clipboard.writeText(
                                    detail.codePhrase,
                                  );
                                  setMessage("Đã sao chép mã giao bài.");
                                })
                              }
                            >
                              <Icon name="copy" /> Sao chép mã
                            </button>
                          )}
                          {!published && (
                            <button
                              disabled={busy || transferring || demo}
                              title={demo ? 'Bản xem thử chưa mô phỏng tải lại đề' : undefined}
                              onClick={() =>
                                void run(async () => {
                                  await unwrap(
                                    api.invoke("assignments.retryUpload", {
                                      assignmentId: selected,
                                    }),
                                  );
                                  setMessage("Đã yêu cầu tải đề lại.");
                                })
                              }
                            >
                              Tải đề lại
                            </button>
                          )}
                        </section>
                      ) : (
                        <section className="student-action" data-ready={currentStudent?.local.hasWorkCopy}>
                          <div>
                            <h3>
                              {currentStudent?.local.hasWorkCopy
                                ? "Đã nhận đề"
                                : "Đề bài đã sẵn sàng"}
                            </h3>
                            <p>
                              {currentStudent?.local.hasWorkCopy
                                ? "Làm bài trong thư mục riêng, sau đó chọn bộ file để nộp."
                                : "File được kiểm tra trước khi đưa vào thư mục làm bài."}
                            </p>
                          </div>
                          <button
                            className={currentStudent?.local.hasWorkCopy ? '' : 'primary'}
                            disabled={busy || transferring}
                            onClick={() =>
                              void run(async () => {
                                if (currentStudent?.local.hasWorkCopy) {
                                  await unwrap(api.invoke('shell.openFolder', { target: 'work', assignmentId: selected }));
                                } else {
                                  const result = await unwrap(api.invoke('student.fetch', { assignmentId: selected }));
                                  track(result.operationId, selected, 'fetch', detail.totalSize);
                                }
                                if (demo && currentStudent?.local.hasWorkCopy)
                                  setMessage(
                                    "Xem thử: chưa có thư mục thật để mở.",
                                  );
                              })
                            }
                          >
                            {currentStudent?.local.hasWorkCopy
                              ? "Mở thư mục bài"
                              : "Nhận đề bài"}{" "}

                          </button>
                        </section>
                      )}
                      <div className="metadata">
                        <div>
                          <small>Hạn nộp</small>
                          <span>{date(detail.deadlineAt)}</span>
                        </div>
                        <div>
                          <small>Bộ đề</small>
                          <span>
                            {detail.fileCount} file · {size(detail.totalSize)}
                          </span>
                        </div>
                        {lecturer && (
                          <button
                            className="text-button"
                            onClick={() => setModal("deadline")}
                          >
                            Sửa hạn nộp
                          </button>
                        )}
                      </div>
                      {latestTransfer && (
                        <section className="transfer" role="status">
                          <div>
                            <span>
                              {latestTransfer.kind === "submit" &&
                              latestTransfer.phase === "succeeded" &&
                              !latestTransfer.receipt
                                ? "Đang chờ biên nhận máy chủ"
                                : phases[latestTransfer.phase]}
                            </span>
                            <span>
                              {size(latestTransfer.bytesDone)} /{" "}
                              {size(latestTransfer.bytesTotal)}
                            </span>
                          </div>
                          <progress
                            max={Math.max(1, latestTransfer.bytesTotal)}
                            value={latestTransfer.bytesDone}
                          />
                          {latestTransfer.queuePosition && (
                            <p>
                              Vị trí hàng đợi: {latestTransfer.queuePosition}
                            </p>
                          )}
                          {latestTransfer.error && (
                            <p className="error">
                              {latestTransfer.error.message}
                            </p>
                          )}
                          {transferring && (
                            <button
                              disabled={busy || demo}
                              title={
                                demo
                                  ? "Mock hiện chưa mô phỏng huỷ tiến trình"
                                  : undefined
                              }
                              onClick={() =>
                                void run(async () => {
                                  await unwrap(
                                    api.invoke("transfer.cancel", {
                                      operationId: latestTransfer.operationId,
                                    }),
                                  );
                                })
                              }
                            >
                              Huỷ truyền
                            </button>
                          )}
                        </section>
                      )}
                      <details className="files">
                        <summary>
                          Xem {detail.manifest.files.length} file trong đề
                        </summary>
                        {detail.manifest.files.map((f) => (
                          <div key={f.path}>
                            <span>{f.path}</span>
                            <span>{size(f.size)}</span>
                          </div>
                        ))}
                      </details>
                      {lecturer ? (
                        <section className="submissions">
                          <div className="section-label">
                            <h3>Bài nộp</h3>
                            <button
                              disabled={busy || demo || !published}
                              title={
                                demo
                                  ? "Thu file thật cần Electron và worker"
                                  : undefined
                              }
                              onClick={() =>
                                void run(async () => {
                                  await unwrap(
                                    api.invoke("submissions.collectNow", {
                                      assignmentId: selected,
                                    }),
                                  );
                                  setMessage(
                                    "Đã yêu cầu thu bài. Theo dõi tiến trình để biết kết quả.",
                                  );
                                })
                              }
                            >
                              Thu bài về máy
                            </button>
                          </div>
                          {demo && (
                            <p className="hint">
                              Bảng mẫu · thu file thật chưa khả dụng trong bản
                              xem thử.
                            </p>
                          )}
                          <div className="table-scroll">
                            <table>
                              <thead>
                                <tr>
                                  <th>Sinh viên</th>
                                  <th>Trạng thái</th>
                                  <th>Lần nộp</th>
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((row) => (
                                  <tr key={row.student.id}>
                                    <td>
                                      <strong>{row.student.fullName}</strong>
                                      <small>{row.student.mssv}</small>
                                    </td>
                                    <td>
                                      <span
                                        className={
                                          row.state === "da_nop"
                                            ? "status-good"
                                            : ""
                                        }
                                      >
                                        {row.state === "da_nop"
                                          ? "Đã nộp"
                                          : row.state === "nop_tre"
                                            ? "Nộp trễ"
                                            : "Chưa nộp"}
                                      </span>
                                    </td>
                                    <td>{row.submitCount || "—"}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          {rows.length === 0 && (
                            <p className="hint">
                              Chưa có sinh viên tham gia bài này.
                            </p>
                          )}
                          <button
                            className="text-button delete-action"
                            onClick={() => setModal("delete")}
                          >
                            Xoá bài tập
                          </button>
                        </section>
                      ) : (
                        <section className="submit-section">
                          <h3>Nộp bài làm</h3>
                          <p>
                            {selection
                              ? `Đã chọn: ${selection.label} · ${selection.fileCount} file · ${size(selection.totalSize)}.`
                              : "Chọn file hoặc thư mục bài làm."}{" "}
                            Bản mới chỉ thay bản cũ sau khi được xác minh.
                          </p>
                          <div className="actions">
                            <button
                              disabled={busy || transferring}
                              onClick={() => void pick("files")}
                            >
                              Chọn file
                            </button>
                            <button
                              disabled={busy || transferring}
                              onClick={() => void pick("directory")}
                            >
                              Chọn thư mục
                            </button>
                            <button
                              className={currentStudent?.local.hasWorkCopy ? 'primary' : ''}
                              disabled={!selection || busy || transferring}
                              onClick={() => {
                                if (!selection || !currentStudent) return;
                                setError('');
                                setReview({ id: selected, payload: selection, previous: currentStudent.latestReceipt?.version ?? 0 });
                              }}
                            >
                              Kiểm tra bài nộp
                            </button>
                          </div>
                          {receipt && (
                            <div className="receipt">
                              <h3>
                                {demo ? "Biên nhận mẫu" : "Đã nhận bài nộp"}
                              </h3>
                              <p className="receipt-version">
                                Phiên bản {receipt.version} ·{" "}
                                {date(receipt.receivedAt)}
                              </p>
                              <p>
                                {receipt.isLate ? "Nộp trễ hạn" : "Đúng hạn"} ·{" "}
                                {receipt.fileCount} file
                              </p>
                              <small>Mã băm xác nhận</small>
                              <code>{receipt.manifestHash}</code>
                            </div>
                          )}
                        </section>
                      )}
                    </>
                  )}
                </section>
              </div>
            </>
          )}
          {page === "students" && (
            <section className="surface roster" aria-label="Danh sách sinh viên">
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Sinh viên</th>
                      <th>Lớp</th>
                      <th>Tài khoản</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((student) => (
                      <tr key={student.id}>
                        <td>
                          <strong>{student.fullName}</strong>
                          <small>{student.mssv}</small>
                        </td>
                        <td>{student.classLabel ?? "—"}</td>
                        <td>
                          {student.disabled
                            ? "Đã vô hiệu hoá"
                            : student.activated
                              ? "Đã kích hoạt"
                              : "Chờ kích hoạt"}
                        </td>
                        <td>
                          <button
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await unwrap(
                                  api.invoke("students.setDisabled", {
                                    studentId: student.id,
                                    disabled: !student.disabled,
                                  }),
                                );
                                setStudents(
                                  await unwrap(api.invoke("students.list")),
                                );
                              })
                            }
                          >
                            {student.disabled ? "Mở lại" : "Vô hiệu hoá"}
                          </button>
                          <button
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                const code = await unwrap(
                                  api.invoke("students.reissueActivation", {
                                    studentId: student.id,
                                  }),
                                );
                                setMessage(
                                  `Mã kích hoạt của ${code.mssv}: ${code.activationCode}. Hạn: ${date(code.activationExpiresAt)}`,
                                );
                              })
                            }
                          >
                            Cấp lại mã
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {page === "settings" && settings && (
            <section className="surface settings">
              {!lecturer && <div className="setting-row">
                <div>
                  <h3>Nhắc hạn nộp</h3>
                  <p>{demo ? 'Bản xem thử chỉ mô phỏng tuỳ chọn này.' : 'Khi ứng dụng đang chạy, nhận một thông báo trong 24 giờ trước hạn cho mỗi bài chưa có biên nhận.'}</p>
                </div>
                <label className="checkbox">
                  <input type="checkbox" disabled={busy}
                    checked={settings.deadlineReminders ?? false}
                    onChange={e => {
                      // Show the new state at once; restore the saved one if main rejects it.
                      const deadlineReminders = e.target.checked;
                      const previous = settings;
                      setSettings({ ...settings, deadlineReminders });
                      void run(async () => {
                        try {
                          setSettings(await unwrap(api.invoke('settings.update', { deadlineReminders })));
                        } catch (error) {
                          setSettings(previous);
                          throw error;
                        }
                      });
                    }} />
                  Nhắc trên máy này
                </label>
              </div>}
              <div className="setting-row">
                <div>
                  <h3>Khóa mã hóa đầu cuối</h3>
                  <p>{cryptoStatus?.recoveryRequired ? 'Thiếu khóa cục bộ; hãy khôi phục từ bản sao lưu trước khi nhận/nộp nội dung mới.' : 'Fingerprint công khai để trao đổi và xác minh qua kênh độc lập.'}</p>
                  {cryptoStatus?.fingerprint && <code>{cryptoStatus.fingerprint}</code>}
                  {!cryptoStatus?.fingerprint && <p className="error">Chưa có khóa cục bộ. Cần khôi phục khóa.</p>}
                </div>
                <div className="actions">
                  {cryptoStatus?.fingerprint && <button disabled={busy} onClick={() => void run(async () => {
                    await navigator.clipboard.writeText(cryptoStatus.fingerprint!);
                    setMessage('Đã sao chép fingerprint của bạn.');
                  })}>Sao chép fingerprint</button>}
                  <button disabled={busy || !cryptoStatus?.fingerprint} onClick={() => void run(async () => {
                    const backup = await unwrap(api.invoke('crypto.exportRecovery'));
                    if (backup.saved && backup.phrase) setRecoveryPhrase(backup.phrase);
                  })}>Tạo bản sao lưu khóa</button>
                  {cryptoStatus?.recoveryRequired && <button disabled={busy} onClick={() => setModal('crypto-import')}>Khôi phục khóa</button>}
                </div>
              </div>
              {recoveryPhrase && <div className="notice" role="status">
                <strong>Lưu cụm khôi phục ở nơi an toàn, tách khỏi thiết bị này. Không thể xem lại sau khi đóng.</strong>
                <code>{recoveryPhrase}</code>
                <button onClick={() => setRecoveryPhrase(null)}>Đã lưu</button>
              </div>}
              <h2>Thư mục lưu bài</h2>
              {(["workDir", "collectDir"] as const).map((field) => (
                <div className="setting-row" key={field}>
                  <div>
                    <h3>
                      {field === "workDir"
                        ? "Thư mục làm bài"
                        : "Thư mục thu bài"}
                    </h3>
                    <p>{settings[field]}</p>
                  </div>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const value = await unwrap(
                          api.invoke("settings.chooseDirectory", { field }),
                        );
                        if (value) setSettings(value);
                      })
                    }
                  >
                    Thay đổi
                  </button>
                </div>
              ))}
              <div className="setting-row">
                <div>
                  <h3>Chia sẻ lại đề bài</h3>
                  <p>Khi ứng dụng đang mở, giúp bạn cùng mạng nhận đề.</p>
                </div>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={settings.seedingEnabled}
                    disabled={busy}
                    onChange={(e) => {
                      const seedingEnabled = e.target.checked;
                    const previous = settings;
                    setSettings({ ...settings, seedingEnabled });
                    void run(async () => {
                      try {
                        setSettings(await unwrap(api.invoke("settings.update", { seedingEnabled })));
                      } catch (error) {
                        setSettings(previous);
                        throw error;
                      }
                    });
                    }}
                  />
                  Bật chia sẻ
                </label>
              </div>
              <label>
                Số lượt chia sẻ đồng thời
                <select
                  value={settings.seedingConcurrency}
                  disabled={busy}
                  onChange={(e) => {
                    const seedingConcurrency = Number(e.target.value);
                    void run(async () =>
                      setSettings(
                        await unwrap(
                          api.invoke("settings.update", { seedingConcurrency }),
                        ),
                      ),
                    );
                  }}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              <div className="setting-row"><div><h3>Cache chia sẻ</h3><p>Xoá bản đề dùng để chia sẻ lại. Bản làm bài của bạn được giữ nguyên.</p></div><button disabled={busy || demo} title={demo ? 'Mock chưa mô phỏng xoá cache' : undefined} onClick={() => setModal('cache')}>Xoá cache</button></div>
            </section>
          )}

        </div>
      </main>
      {review && <Modal title="Kiểm tra bài nộp" close={() => { if (!busy) { setReview(null); setError(''); } }}>
        {reviewed ? <>
          <h3>{reviewed.title}</h3>
          <p>{review.previous ? `Máy chủ đang giữ phiên bản ${review.previous}. Bản mới sẽ thay bản này sau khi được xác nhận.` : 'Đây là lần nộp đầu tiên cho bài tập này.'}</p>
          <p><strong>{review.payload.label}</strong> · {review.payload.fileCount} tệp · {size(review.payload.totalSize)}</p>
          {review.payload.files ? <ul className="review-files" aria-label="Tệp sẽ gửi">
            {review.payload.files.map(file => <li key={file.path}><span>{file.path}</span><small>{size(file.size)}</small></li>)}
          </ul> : <p>Bản desktop này chỉ cung cấp tên thư mục và tổng số tệp.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            <button disabled={busy} onClick={() => { setReview(null); setError(''); }}>Quay lại</button>
            <button className="primary" disabled={busy || transferring} onClick={() => void confirmSubmission()}>Xác nhận gửi bài</button>
          </div>
        </> : <p role="alert">Bài tập này không còn trong danh sách.</p>}
      </Modal>}
      {modal && (
        <Modal
          title={
            modal === "create"
              ? "Tạo bài tập mới"
              : modal === "delete"
                ? "Xoá bài tập này?"
                : modal === "import"
                  ? "Nhập danh sách sinh viên"
                  : modal === 'crypto-import' ? 'Khôi phục khóa mã hóa'
                  : modal === 'cache' ? 'Xoá cache chia sẻ?' : "Thay đổi hạn nộp"
          }
          close={() => {
            if (!busy) setModal(null);
          }}
        >
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {modal === 'cache' && <><p>Các đề đã lưu để chia sẻ sẽ bị xoá khỏi cache. Bạn có thể nhận lại đề khi cần.</p><button className="primary" disabled={busy} onClick={() => void run(async () => { await unwrap(api.invoke('cache.clear', {})); setModal(null); setMessage('Đã xoá cache chia sẻ.'); await refresh(); })}>Xác nhận xoá cache</button></>}
          {modal === "create" && (
            <form onSubmit={create}>
              <label>
                Tên bài tập
                <input
                  name="title"
                  required
                  maxLength={200}
                  autoFocus
                  placeholder="Ví dụ: Bài tập 3 — Cây nhị phân"
                />
              </label>
              <label>
                Mô tả
                <textarea name="description" rows={3} />
              </label>
              <label>
                Hạn nộp (không bắt buộc)
                <input type="datetime-local" name="deadline" />
              </label>
              <div className="payload-picker">
                <p>
                  {selection
                    ? `${selection.label} · ${selection.fileCount} file · ${size(selection.totalSize)}`
                    : "Chọn file đề, hoặc cả thư mục chứa bộ đề cần giao."}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void pick("files")}
                >
                  Chọn file đề
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void pick("directory")}
                >
                  Chọn thư mục đề
                </button>
                {demo && (
                  <small>
                    Xem thử sử dụng bộ file mẫu, không mở hộp thoại máy tính.
                  </small>
                )}
              </div>
              <fieldset>
                <legend>Xác minh fingerprint từng sinh viên đã kích hoạt</legend>
                <p>Đối chiếu fingerprint hiển thị với giá trị nhận từ chính sinh viên qua kênh độc lập đáng tin cậy. Không xác minh bằng cách hỏi lại qua cùng máy chủ.</p>
                {cryptoRoster.map((student) => (
                  <label key={student.userId}>
                    {student.fullName} · {student.mssv}
                    <small>Fingerprint trên máy chủ: {student.fingerprint}</small>
                    <input
                      name={`fingerprint-${student.userId}`}
                      minLength={64}
                      maxLength={64}
                      pattern="[0-9a-fA-F]{64}"
                      placeholder="Nhập fingerprint đã xác minh"
                      required
                    />
                  </label>
                ))}
                {cryptoRoster.length === 0 && <p>Chưa có sinh viên kích hoạt có khóa mã hóa để xác minh.</p>}
              </fieldset>
              <button className="primary" disabled={busy || !selection}>
                {busy ? "Đang tạo…" : "Tạo và tải đề lên"}
              </button>
            </form>
          )}
          {modal === 'crypto-import' && <form onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const restored = await unwrap(api.invoke('crypto.importRecovery', { phrase: importPhrase }));
              setCryptoStatus({ fingerprint: restored.fingerprint, recoveryRequired: false });
              setImportPhrase('');
              setModal(null);
              setMessage('Đã khôi phục khóa mã hóa.');
            });
          }}>
            <p>Chọn tệp bản sao lưu trong hộp thoại tiếp theo, rồi nhập cụm khôi phục đã lưu khi tạo bản sao.</p>
            <label>Cụm khôi phục<input value={importPhrase} onChange={(event) => setImportPhrase(event.target.value)} minLength={20} maxLength={200} required /></label>
            <button className="primary" disabled={busy || importPhrase.length < 20}>Chọn bản sao lưu và khôi phục</button>
          </form>}
          {modal === "delete" && (
            <>
              <p>
                Đề và toàn bộ bài nộp của bài tập này sẽ bị xoá. Không thể hoàn
                tác.
              </p>
              <div className="actions">
                <button onClick={() => setModal(null)} disabled={busy}>
                  Giữ bài tập
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await unwrap(
                        api.invoke("assignments.delete", {
                          assignmentId: selected,
                        }),
                      );
                      setModal(null);
                      await refresh();
                    })
                  }
                >
                  Xác nhận xoá
                </button>
              </div>
            </>
          )}
          {modal === "deadline" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const value = String(
                  new FormData(e.currentTarget).get("deadline") ?? "",
                );
                void run(async () => {
                  await unwrap(
                    api.invoke("assignments.update", {
                      assignmentId: selected,
                      changes: {
                        deadlineAt: value
                          ? new Date(value).toISOString()
                          : null,
                      },
                    }),
                  );
                  setModal(null);
                  await refresh();
                });
              }}
            >
              <p>Để trống để bỏ hạn nộp. Thời gian theo múi giờ máy của bạn.</p>
              <label>
                Hạn mới
                <input name="deadline" type="datetime-local" defaultValue={detail?.deadlineAt ? new Date(new Date(detail.deadlineAt).getTime() - new Date(detail.deadlineAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}/>
              </label>
              <button disabled={busy} className="primary">
                Lưu hạn nộp
              </button>
            </form>
          )}
          {modal === "import" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const csv = String(new FormData(e.currentTarget).get("csv"));
                void run(async () => {
                  const result = await unwrap(
                    api.invoke("students.import", { csv }),
                  );
                  if (result.errors.length)
                    throw new Error(
                      result.errors
                        .map((row) => `Dòng ${row.line}: ${row.message}`)
                        .join("; "),
                    );
                  const output = [
                    "mssv,ma_kich_hoat",
                    ...result.created.map(
                      (row) =>
                        `${row.student.mssv},${row.activation.activationCode}`,
                    ),
                  ].join("\n");
                  if (result.created.length) {
                    const saved = await unwrap(
                      api.invoke("file.saveText", {
                        suggestedName: "ma-kich-hoat.csv",
                        content: output,
                      }),
                    );
                    setMessage(
                      `${demo ? "Kết quả mẫu: " : ""}${result.created.length} tài khoản; ${result.skipped.length} dòng bỏ qua. ${saved.saved ? "Đã yêu cầu lưu mã kích hoạt." : "Chưa lưu mã kích hoạt: " + output}`,
                    );
                  } else setMessage("Không có tài khoản mới.");
                  setStudents(await unwrap(api.invoke("students.list")));
                  setModal(null);
                });
              }}
            >
              <label>
                Nội dung CSV
                <textarea
                  name="csv"
                  required
                  rows={7}
                  placeholder={"mssv,ho_ten,lop\n20210004,Nguyễn Văn An,CNTT"}
                />
              </label>
              {demo && (
                <p className="hint">
                  Mock trả kết quả mẫu cố định; không nhập tài khoản thật.
                </p>
              )}
              <button className="primary" disabled={busy}>
                Nhập và xuất mã kích hoạt
              </button>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
