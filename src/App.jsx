
import React, { useEffect, useState } from "react";
import "./App.css";

const BACKEND_URL = "";

const EMPTY_STATS = {
  total_meetings: 0,
  summaries_generated: 0,
  total_action_items: 0,
  total_decisions: 0
};

function App() {
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [authForm, setAuthForm] = useState({
    name: "",
    email: "",
    password: ""
  });
  const [authLoading, setAuthLoading] = useState(false);

  const [activePage, setActivePage] = useState("Dashboard");
  const [backendStatus, setBackendStatus] = useState("Checking...");
  const [file, setFile] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [meetings, setMeetings] = useState([]);
  const [stats, setStats] = useState(EMPTY_STATS);
  const [result, setResult] = useState(null);

  const [newTask, setNewTask] = useState({
    task: "",
    assigned_to: "",
    deadline: ""
  });

  const [editingTaskId, setEditingTaskId] = useState(null);
  const [editForm, setEditForm] = useState({
    task: "",
    assigned_to: "",
    deadline: "",
    status: "Pending"
  });
  const [savingTask, setSavingTask] = useState(false);

  async function apiRequest(path, options = {}) {
    let response;

    try {
      response = await fetch(`${BACKEND_URL}${path}`, {
        ...options,
        credentials: "include"
      });
    } catch (err) {
      throw new Error(
        "Cannot reach the backend. Check Flask and Vite proxy."
      );
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        data.error || data.message || `Request failed (${response.status}).`
      );
    }

    return data;
  }

  useEffect(() => {
    checkBackend();
    restoreSession();
  }, []);

  async function checkBackend() {
    try {
      await apiRequest("/");
      setBackendStatus("Connected");
    } catch (err) {
      console.error(err);
      setBackendStatus("Disconnected");
    }
  }

  async function restoreSession() {
    try {
      const data = await apiRequest("/auth/me");
      setUser(data.user);
      await refreshData();
    } catch {
      setUser(null);
    }
  }

  async function refreshData() {
    await Promise.all([loadMeetings(), loadStats()]);
  }

  async function loadMeetings() {
    try {
      const data = await apiRequest("/meetings");
      setMeetings(data.meetings || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadStats() {
    try {
      const data = await apiRequest("/stats");
      setStats({ ...EMPTY_STATS, ...data });
    } catch (err) {
      console.error("Statistics error:", err);
    }
  }

  function showMessage(message) {
    setSuccess(message);
    setError("");
    window.setTimeout(() => setSuccess(""), 3500);
  }

  async function handleAuthentication(event) {
    event.preventDefault();
    setAuthLoading(true);
    setError("");
    setSuccess("");

    try {
      const endpoint =
        authMode === "register"
          ? "/auth/register"
          : "/auth/login";

      const payload =
        authMode === "register"
          ? authForm
          : {
              email: authForm.email.trim().toLowerCase(),
              password: authForm.password
            };

      const data = await apiRequest(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      if (!data.user) {
        throw new Error("Login response did not contain user information.");
      }

      setUser(data.user);
      setAuthForm({
        name: "",
        email: "",
        password: ""
      });

      setActivePage("Dashboard");
      await refreshData();

      showMessage(
        authMode === "register"
          ? "Account created successfully."
          : "Welcome back."
      );
    } catch (err) {
      console.error("Authentication error:", err);
      setError(err.message);
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    try {
      await apiRequest("/auth/logout", {
        method: "POST"
      });

      setUser(null);
      setMeetings([]);
      setResult(null);
      setStats(EMPTY_STATS);
      setActivePage("Dashboard");
      setError("");
      setSuccess("");
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleUpload(event) {
    event.preventDefault();

    if (!file) {
      setError("Please select an audio file first.");
      return;
    }

    setProcessing(true);
    setError("");
    setSuccess("");
    setResult(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const uploaded = await apiRequest("/upload", {
        method: "POST",
        body: formData
      });

      const meeting = await apiRequest(
        `/meetings/${uploaded.meeting_id}`
      );

      setResult(meeting);
      setActivePage("Summary");
      setFile(null);

      showMessage("Meeting processed successfully.");
      await refreshData();
    } catch (err) {
      console.error("Upload error:", err);
      setError(err.message);
    } finally {
      setProcessing(false);
    }
  }

  async function openMeeting(id) {
    setError("");

    try {
      const meeting = await apiRequest(`/meetings/${id}`);
      setResult(meeting);
      setActivePage("Summary");
      setEditingTaskId(null);
    } catch (err) {
      setError(err.message);
    }
  }

  function startEditing(task) {
    setEditingTaskId(task.id);
    setEditForm({
      task: task.task || "",
      assigned_to: task.assigned_to || "",
      deadline: task.deadline || "",
      status: task.status || "Pending"
    });
  }

  function cancelEditing() {
    setEditingTaskId(null);
    setEditForm({
      task: "",
      assigned_to: "",
      deadline: "",
      status: "Pending"
    });
  }

  async function reloadCurrentMeeting() {
    if (!result?.id) return;
    const meeting = await apiRequest(`/meetings/${result.id}`);
    setResult(meeting);
  }

  async function saveTask(taskId) {
    if (!editForm.task.trim()) {
      setError("Task description cannot be empty.");
      return;
    }

    setSavingTask(true);
    setError("");

    try {
      await apiRequest(`/tasks/${taskId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editForm)
      });

      await reloadCurrentMeeting();
      cancelEditing();
      showMessage("Task updated.");
      await loadStats();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingTask(false);
    }
  }

  async function changeTaskStatus(task, status) {
    try {
      await apiRequest(`/tasks/${task.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: task.task,
          assigned_to: task.assigned_to,
          deadline: task.deadline,
          status
        })
      });

      await reloadCurrentMeeting();
      showMessage("Task status updated.");
    } catch (err) {
      setError(err.message);
    }
  }

  async function addTask(event) {
    event.preventDefault();

    if (!newTask.task.trim() || !result?.id) {
      setError("Enter a task description.");
      return;
    }

    setSavingTask(true);
    setError("");

    try {
      await apiRequest(`/meetings/${result.id}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newTask)
      });

      await reloadCurrentMeeting();

      setNewTask({
        task: "",
        assigned_to: "",
        deadline: ""
      });

      showMessage("Task added.");
      await loadStats();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingTask(false);
    }
  }

  async function deleteTask(taskId) {
    if (!window.confirm("Delete this task?")) return;

    try {
      await apiRequest(`/tasks/${taskId}`, {
        method: "DELETE"
      });

      await reloadCurrentMeeting();
      showMessage("Task deleted.");
      await loadStats();
    } catch (err) {
      setError(err.message);
    }
  }

  function downloadMinutes() {
    if (!result) return;

    const s = result.structured_summary || {};
    const items = s.action_item_details || [];

    const content = [
      "AI MEETING SUMMARIZER - MEETING MINUTES",
      `File: ${result.filename || "Meeting"}`,
      `Date: ${result.meeting_date || ""}`,
      "",
      "MEETING OVERVIEW",
      s.overview || "",
      "",
      "DISCUSSION POINTS",
      ...(s.discussion_points || []).map((x, i) => `${i + 1}. ${x}`),
      "",
      "DECISIONS",
      ...(s.decisions || []).map((x, i) => `${i + 1}. ${x}`),
      "",
      "ACTION ITEMS",
      ...items.map(
        (x, i) =>
          `${i + 1}. ${x.task}\nAssigned to: ${x.assigned_to}\nDeadline: ${x.deadline}\nStatus: ${x.status}`
      ),
      "",
      "CONCLUSION",
      s.conclusion || "",
      "",
      "TRANSCRIPT",
      result.transcript || ""
    ].join("\n");

    const blob = new Blob([content], {
      type: "text/plain;charset=utf-8"
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "meeting-minutes.txt";
    link.click();

    URL.revokeObjectURL(url);
  }

  const summary = result?.structured_summary || {};
  const tasks = summary.action_item_details || [];

  function renderAuthPage() {
    return (
      <div style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "24px",
        background: "linear-gradient(135deg, #f4f0fc, #ffffff)"
      }}>
        <section className="panel" style={{
          width: "100%",
          maxWidth: "430px",
          padding: "32px",
          boxSizing: "border-box"
        }}>
          <div style={{
            textAlign: "center",
            marginBottom: "24px"
          }}>
            <div className="brand-icon" style={{
              margin: "0 auto 12px"
            }}>
              AI
            </div>
            <h1>Meeting AI</h1>
            <p className="muted">Secure AI Meeting Summarizer</p>
          </div>

          {error && (
            <div className="alert alert-error">{error}</div>
          )}

          <h2>
            {authMode === "register"
              ? "Create your account"
              : "Welcome back"}
          </h2>

          <p className="muted">
            {authMode === "register"
              ? "Register to manage your meetings."
              : "Log in to access your meetings."}
          </p>

          <form onSubmit={handleAuthentication}>
            {authMode === "register" && (
              <label>
                Full name
                <input
                  type="text"
                  value={authForm.name}
                  onChange={e =>
                    setAuthForm({
                      ...authForm,
                      name: e.target.value
                    })
                  }
                  placeholder="Your name"
                  autoComplete="name"
                  required
                />
              </label>
            )}

            <label>
              Email address
              <input
                type="email"
                value={authForm.email}
                onChange={e =>
                  setAuthForm({
                    ...authForm,
                    email: e.target.value
                  })
                }
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </label>

            <label>
              Password
              <input
                type="password"
                value={authForm.password}
                onChange={e =>
                  setAuthForm({
                    ...authForm,
                    password: e.target.value
                  })
                }
                placeholder="At least 8 characters"
                minLength={8}
                autoComplete={
                  authMode === "register"
                    ? "new-password"
                    : "current-password"
                }
                required
              />
            </label>

            <button
              className="primary-btn full-btn"
              disabled={authLoading}
            >
              {authLoading
                ? "Please wait..."
                : authMode === "register"
                  ? "Create account"
                  : "Login"}
            </button>
          </form>

          <p style={{
            textAlign: "center",
            marginTop: "20px"
          }}>
            {authMode === "register"
              ? "Already have an account? "
              : "New to Meeting AI? "}

            <button
              type="button"
              className="text-btn"
              onClick={() => {
                setAuthMode(
                  authMode === "register" ? "login" : "register"
                );
                setError("");
              }}
            >
              {authMode === "register" ? "Login" : "Create account"}
            </button>
          </p>

          <p className="muted">Backend: {backendStatus}</p>
        </section>
      </div>
    );
  }

  function renderSidebar() {
    const pages = [
      ["Dashboard", "▦"],
      ["Upload Meeting", "＋"],
      ["Summary", "▤"],
      ["Meeting History", "◷"],
      ["Settings", "⚙"]
    ];

    return (
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">AI</div>
          <div>
            <h2>Meeting AI</h2>
            <span>SMART SUMMARIZER</span>
          </div>
        </div>

        <p className="nav-label">WORKSPACE</p>

        <nav>
          {pages.map(([name, icon]) => (
            <button
              key={name}
              className={`nav-link ${
                activePage === name ? "active" : ""
              }`}
              onClick={() => {
                setActivePage(name);
                setError("");
                setSuccess("");
              }}
            >
              <span className="nav-icon">{icon}</span>
              {name}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="connection">
            <span className={`status-dot ${
              backendStatus === "Connected" ? "online" : "offline"
            }`} />
            <div>
              <strong>Backend</strong>
              <small>{backendStatus}</small>
            </div>
          </div>
          <p>AI Meeting Summarizer</p>
        </div>
      </aside>
    );
  }

  function renderDashboard() {
    return (
      <>
        <div className="page-heading">
          <div>
            <p className="eyebrow">OVERVIEW</p>
            <h1>Dashboard</h1>
            <p className="muted">
              Manage your meetings, summaries and action items.
            </p>
          </div>

          <button
            className="primary-btn"
            onClick={() => setActivePage("Upload Meeting")}
          >
            + Upload Meeting
          </button>
        </div>

        <div className="stats-grid">
          <StatCard title="Total Meetings" value={stats.total_meetings} icon="▤" />
          <StatCard title="Summaries Generated" value={stats.summaries_generated} icon="✧" />
          <StatCard title="Action Items" value={stats.total_action_items} icon="✓" />
          <StatCard title="Decisions" value={stats.total_decisions} icon="◆" />
        </div>

        <section className="panel">
          <div className="section-heading">
            <div>
              <h2>Recent Meetings</h2>
              <p className="muted">Your latest processed meetings.</p>
            </div>

            <button
              className="text-btn"
              onClick={() => setActivePage("Meeting History")}
            >
              View all
            </button>
          </div>

          {meetings.length === 0 ? (
            <EmptyState text="No meetings yet. Upload an audio file to get started." />
          ) : (
            <div className="meeting-list">
              {meetings.slice(0, 5).map(meeting => (
                <div className="meeting-row" key={meeting.id}>
                  <div className="meeting-file-icon">♫</div>
                  <div className="meeting-info">
                    <strong>{meeting.filename}</strong>
                    <small>{meeting.meeting_date}</small>
                  </div>
                  <button
                    className="outline-btn"
                    onClick={() => openMeeting(meeting.id)}
                  >
                    View summary
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </>
    );
  }

  function renderUpload() {
    return (
      <>
        <div className="page-heading">
          <div>
            <p className="eyebrow">NEW MEETING</p>
            <h1>Upload Meeting</h1>
            <p className="muted">
              Upload an audio recording to generate smart meeting minutes.
            </p>
          </div>
        </div>

        <section className="panel upload-panel">
          <div className="upload-symbol">♫</div>
          <h2>Upload your meeting audio</h2>
          <p className="muted">
            Supported formats: MP3, WAV, M4A, MP4, MPEG and WEBM.
          </p>

          <form onSubmit={handleUpload}>
            <label className="file-drop">
              <span className="upload-cloud">↑</span>
              <strong>{file ? file.name : "Choose an audio file"}</strong>
              <small>Click here to browse your computer</small>
              <input
                type="file"
                accept=".mp3,.wav,.m4a,.mp4,.mpeg,.webm,audio/*,video/mp4"
                onChange={e => setFile(e.target.files?.[0] || null)}
              />
            </label>

            <button
              className="primary-btn full-btn"
              disabled={processing}
            >
              {processing
                ? "Processing audio..."
                : "Generate Meeting Summary"}
            </button>
          </form>

          {processing && (
            <p className="processing-note">
              Whisper is transcribing your audio. Please keep this page open.
            </p>
          )}
        </section>

        <section className="panel steps-panel">
          <h2>How it works</h2>
          <div className="steps-grid">
            <div>
              <b>01</b>
              <strong>Upload audio</strong>
              <p>Choose your recording.</p>
            </div>
            <div>
              <b>02</b>
              <strong>Transcription</strong>
              <p>Whisper converts speech into text.</p>
            </div>
            <div>
              <b>03</b>
              <strong>Smart summary</strong>
              <p>TF-IDF extracts important content.</p>
            </div>
            <div>
              <b>04</b>
              <strong>Manage tasks</strong>
              <p>Edit and track action items.</p>
            </div>
          </div>
        </section>
      </>
    );
  }

  function renderTask(task, index) {
    const isEditing = editingTaskId === task.id;

    return (
      <div className="task-card" key={task.id || index}>
        {isEditing ? (
          <div className="edit-task-form">
            <label>
              Task description
              <textarea
                value={editForm.task}
                onChange={e =>
                  setEditForm({ ...editForm, task: e.target.value })
                }
              />
            </label>

            <div className="form-grid">
              <label>
                Assigned to
                <input
                  value={editForm.assigned_to}
                  onChange={e =>
                    setEditForm({
                      ...editForm,
                      assigned_to: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Deadline
                <input
                  value={editForm.deadline}
                  onChange={e =>
                    setEditForm({
                      ...editForm,
                      deadline: e.target.value
                    })
                  }
                />
              </label>

              <label>
                Status
                <select
                  value={editForm.status}
                  onChange={e =>
                    setEditForm({
                      ...editForm,
                      status: e.target.value
                    })
                  }
                >
                  <option>Pending</option>
                  <option>In Progress</option>
                  <option>Completed</option>
                </select>
              </label>
            </div>

            <div className="task-actions">
              <button
                className="primary-btn small-btn"
                onClick={() => saveTask(task.id)}
                disabled={savingTask}
              >
                Save changes
              </button>
              <button className="outline-btn" onClick={cancelEditing}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="task-top">
              <div className="task-number">{index + 1}</div>

              <div className="task-main">
                <strong>{task.task}</strong>
                <div className="task-meta">
                  <span>Assigned: {task.assigned_to || "Not specified"}</span>
                  <span>Deadline: {task.deadline || "Not specified"}</span>
                </div>
              </div>

              <span className={`task-status ${
                String(task.status).toLowerCase().replace(" ", "-")
              }`}>
                {task.status}
              </span>
            </div>

            <div className="task-bottom">
              <label className="status-control">
                Update status
                <select
                  value={task.status || "Pending"}
                  onChange={e => changeTaskStatus(task, e.target.value)}
                >
                  <option>Pending</option>
                  <option>In Progress</option>
                  <option>Completed</option>
                </select>
              </label>

              <div className="task-actions">
                <button
                  className="outline-btn"
                  onClick={() => startEditing(task)}
                  disabled={!task.id}
                >
                  Edit task
                </button>
                <button
                  className="danger-btn"
                  onClick={() => deleteTask(task.id)}
                  disabled={!task.id}
                >
                  Delete
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  function renderSummary() {
    if (!result) {
      return (
        <section className="panel">
          <EmptyState text="No meeting selected. Upload a recording or open one from Meeting History." />
          <button
            className="primary-btn"
            onClick={() => setActivePage("Upload Meeting")}
          >
            Upload Meeting
          </button>
        </section>
      );
    }

    return (
      <>
        <div className="page-heading">
          <div>
            <p className="eyebrow">MEETING MINUTES</p>
            <h1>{summary.meeting_title || "Meeting Summary"}</h1>
            <p className="muted">
              {result.filename} · {result.meeting_date}
            </p>
          </div>

          <button className="primary-btn" onClick={downloadMinutes}>
            ↓ Download Minutes
          </button>
        </div>

        <section className="panel">
          <h2>Meeting Overview</h2>
          <p className="body-copy">
            {summary.overview || "No overview available."}
          </p>
        </section>

        <section className="panel">
          <h2>Important Discussion Points</h2>
          {(summary.discussion_points || []).length ? (
            <ol className="content-list">
              {summary.discussion_points.map((point, index) => (
                <li key={index}>{point}</li>
              ))}
            </ol>
          ) : (
            <p className="muted">No discussion points found.</p>
          )}
        </section>

        <section className="panel">
          <h2>Major Decisions Made</h2>
          {(summary.decisions || []).length ? (
            <ul className="content-list">
              {summary.decisions.map((decision, index) => (
                <li key={index}>{decision}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">No decisions identified.</p>
          )}
        </section>

        <section className="panel">
          <div className="section-heading">
            <div>
              <h2>Action Items</h2>
              <p className="muted">Add, edit, assign and track tasks.</p>
            </div>
            <span className="count-pill">{tasks.length} tasks</span>
          </div>

          <form className="add-task-form" onSubmit={addTask}>
            <h3>Add a new task</h3>

            <label>
              Task description *
              <textarea
                value={newTask.task}
                onChange={e =>
                  setNewTask({ ...newTask, task: e.target.value })
                }
                placeholder="Enter the task..."
                required
              />
            </label>

            <div className="form-grid">
              <label>
                Assigned to
                <input
                  value={newTask.assigned_to}
                  onChange={e =>
                    setNewTask({
                      ...newTask,
                      assigned_to: e.target.value
                    })
                  }
                  placeholder="Person responsible"
                />
              </label>

              <label>
                Deadline
                <input
                  value={newTask.deadline}
                  onChange={e =>
                    setNewTask({
                      ...newTask,
                      deadline: e.target.value
                    })
                  }
                  placeholder="e.g. Monday"
                />
              </label>
            </div>

            <button
              className="primary-btn small-btn"
              disabled={savingTask}
            >
              {savingTask ? "Adding..." : "+ Add Task"}
            </button>
          </form>

          <div className="task-summary">
            <span>
              Pending: {tasks.filter(t => t.status === "Pending").length}
            </span>
            <span>
              In Progress: {tasks.filter(t => t.status === "In Progress").length}
            </span>
            <span>
              Completed: {tasks.filter(t => t.status === "Completed").length}
            </span>
          </div>

          {tasks.length ? (
            <div className="task-list">
              {tasks.map((task, index) => renderTask(task, index))}
            </div>
          ) : (
            <EmptyState text="No action items found. Add a task above." />
          )}
        </section>

        <section className="panel">
          <h2>Conclusion</h2>
          <p className="body-copy">
            {summary.conclusion || "No conclusion available."}
          </p>
        </section>

        <section className="panel">
          <h2>Full Transcript</h2>
          <details>
            <summary>Show or hide transcript</summary>
            <p className="transcript">
              {result.transcript || "No transcript available."}
            </p>
          </details>
        </section>
      </>
    );
  }

  function renderHistory() {
    return (
      <>
        <div className="page-heading">
          <div>
            <p className="eyebrow">YOUR RECORDS</p>
            <h1>Meeting History</h1>
            <p className="muted">Open a previous meeting.</p>
          </div>

          <button className="primary-btn" onClick={refreshData}>
            Refresh
          </button>
        </div>

        <section className="panel">
          {meetings.length === 0 ? (
            <EmptyState text="Your processed meetings will appear here." />
          ) : (
            <div className="meeting-list">
              {meetings.map(meeting => (
                <div className="meeting-row" key={meeting.id}>
                  <div className="meeting-file-icon">♫</div>
                  <div className="meeting-info">
                    <strong>{meeting.filename}</strong>
                    <small>{meeting.meeting_date}</small>
                  </div>
                  <button
                    className="outline-btn"
                    onClick={() => openMeeting(meeting.id)}
                  >
                    Open meeting
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </>
    );
  }

  function renderSettings() {
    return (
      <>
        <div className="page-heading">
          <div>
            <p className="eyebrow">APPLICATION</p>
            <h1>Settings</h1>
            <p className="muted">
              Backend connection and application information.
            </p>
          </div>
        </div>

        <section className="panel settings-panel">
          <h2>Backend Connection</h2>
          <p>Status: <strong>{backendStatus}</strong></p>
          <p className="muted">Backend URL: {BACKEND_URL || "Vite proxy"}</p>

          <button className="outline-btn" onClick={checkBackend}>
            Test connection
          </button>

          <hr />

          <h2>About</h2>
          <p className="muted">
            AI Meeting Summarizer uses Whisper for speech-to-text
            transcription and TF-IDF for extracting important meeting content.
          </p>
        </section>
      </>
    );
  }

  if (!user) {
    return renderAuthPage();
  }

  return (
    <div className="app-layout">
      {renderSidebar()}

      <main className="main-content">
        <header className="topbar">
          <span>AI Meeting Summarizer</span>

          <div style={{
            display: "flex",
            alignItems: "center",
            gap: "14px"
          }}>
            <span className="topbar-status">
              <span className={`status-dot ${
                backendStatus === "Connected" ? "online" : "offline"
              }`} />
              {backendStatus}
            </span>

            <span className="muted">{user.name}</span>

            <button className="outline-btn" onClick={handleLogout}>
              Logout
            </button>
          </div>
        </header>

        <div className="page-content">
          {error && (
            <div className="alert alert-error">
              {error}
              <button onClick={() => setError("")}>×</button>
            </div>
          )}

          {success && (
            <div className="alert alert-success">
              {success}
              <button onClick={() => setSuccess("")}>×</button>
            </div>
          )}

          {activePage === "Dashboard" && renderDashboard()}
          {activePage === "Upload Meeting" && renderUpload()}
          {activePage === "Summary" && renderSummary()}
          {activePage === "Meeting History" && renderHistory()}
          {activePage === "Settings" && renderSettings()}
        </div>
      </main>
    </div>
  );
}

function StatCard({ title, value, icon }) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{title}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <strong>{value ?? 0}</strong>
    </div>
  );
}

function EmptyState({ text }) {
  return <div className="empty-state">{text}</div>;
}

export default App;
