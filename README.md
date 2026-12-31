# 🎙️ AI Meeting Summarizer

An AI-powered application that automatically converts meeting audio into text and generates meaningful meeting summaries, important discussion points, decisions, and action items.

## 📌 Project Overview

AI Meeting Summarizer is a web-based application developed to make meeting documentation easier and faster.

Users can upload meeting recordings, and the system uses OpenAI Whisper for speech-to-text transcription and TF-IDF-based text summarization to identify important information.

It generates structured Minutes of Meeting (MoM), including meeting overviews, discussion points, decisions, and action items.

The application is designed for both students and working professionals.

## ✨ Features

- **User Authentication:** Secure user registration and login.
- **Audio Upload:** Upload meeting recordings in MP3, WAV, M4A, MP4, MPEG and WEBM formats.
- **Speech-to-Text:** Converts audio recordings into text using OpenAI Whisper.
- **Automatic Summarization:** Uses TF-IDF and Cosine Similarity to identify important sentences.
- **Smart Meeting Minutes:** Generates structured meeting summaries.
- **Discussion Points:** Extracts important topics discussed during meetings.
- **Decision Extraction:** Identifies important decisions made during meetings.
- **Action Item Management:** Add, edit, delete and update task status.
- **Meeting History:** Stores and displays previously processed meetings.
- **Dashboard:** Displays meeting statistics and summaries.
- **Download Meeting Minutes:** Download generated meeting notes as a text file.

## 🛠️ Technologies Used

| Technology | Purpose |
|---|---|
| Python | Backend programming |
| Flask | Backend framework |
| React.js | Frontend development |
| Vite | Frontend development server |
| OpenAI Whisper | Speech-to-text transcription |
| TF-IDF | Text summarization |
| Cosine Similarity | Sentence similarity calculation |
| SQLite | Database management |
| HTML & CSS | User interface design |
| JavaScript | Frontend functionality |
| Flask-CORS | Frontend-backend communication |
| Cloudflare Tunnel | Temporary public access for testing |

## ⚙️ System Workflow

1. User registers or logs into the application.
2. User uploads a meeting audio recording.
3. Whisper processes the audio and generates a transcript.
4. The transcript is divided into sentences.
5. TF-IDF calculates the importance of sentences.
6. Cosine Similarity helps identify relevant sentences.
7. The application generates structured meeting minutes.
8. Decisions and action items are identified.
9. Meeting information is stored in SQLite.
10. Users can view, manage and download meeting summaries.

## 🏗️ Project Architecture

```text
AI Meeting Summarizer
        |
        v
   React Frontend
        |
        v
   Flask Backend
        |
        v
   Audio Upload
        |
        v
   Whisper Model
        |
        v
 Speech-to-Text
        |
        v
  TF-IDF Algorithm
        |
        v
 Cosine Similarity
        |
        v
  Meeting Summary
        |
        v
 Decisions & Action Items
        |
        v
    SQLite Database
        |
        v
 Dashboard & Meeting History
```

## 📂 Project Structure

```text
ai-meeting-summarizer/
│
├── backend/
│   ├── app.py
│   ├── meetings.db
│   ├── uploads/
│   ├── requirements.txt
│   └── .env
│
├── src/
│   ├── App.jsx
│   ├── App.css
│   └── main.jsx
│
├── public/
├── index.html
├── package.json
├── vite.config.js
├── .gitignore
└── README.md
```

*Note: Private files such as `.env`, the local database and virtual environment should not be committed to GitHub.*

## 🚀 Installation and Setup

### 1. Clone the Repository

```bash
git clone https://github.com/vswetha071/ai-meeting-summarizer.git
cd ai-meeting-summarizer
```

### 2. Setup Frontend

```bash
npm install
```

### 3. Setup Backend

Open a terminal:

```bash
cd backend
python -m venv venv
```

Activate the virtual environment on Windows:

```powershell
.\venv\Scripts\activate
```

Install the Python dependencies:

```bash
pip install -r requirements.txt
```

### 4. Configure Environment Variables

Create a `.env` file inside the backend folder:

```env
FLASK_SECRET_KEY=your_random_secret_key
COOKIE_SECURE=false
```

Use your own secret key. Never upload the `.env` file to GitHub.

### 5. Install FFmpeg

Whisper requires FFmpeg to process audio files.

Install FFmpeg and make sure it is available in your system PATH.

### 6. Run the Backend

```bash
python app.py
```

Backend runs at:

`http://127.0.0.1:5001`

### 7. Run the Frontend

Open another terminal in the main project folder:

```bash
npm run dev
```

Frontend runs at:

`http://localhost:5173`

## 🎯 Target Users

- **Students:** Summarize classroom discussions, seminars, group projects and academic meetings.
- **Working Professionals:** Prepare meeting minutes, track project discussions and manage assigned tasks.

## 🔮 Future Enhancements

- Support for multiple languages.
- Speaker identification.
- More advanced AI-based abstractive summarization.
- PDF export of meeting minutes.
- Email sharing of meeting summaries.
- Improved task assignment and deadline reminders.
- Cloud database integration.
- Improved performance for longer audio recordings.

## 🎓 Project Applications

- Corporate meetings
- Online meetings
- Educational institutions
- Student project discussions
- Team collaboration
- Project management

## 👩‍💻 Developed By

**Swetha**

Computer Science and Engineering

Project: AI Meeting Summarizer

## 📄 License

This project is developed for academic and educational purposes.