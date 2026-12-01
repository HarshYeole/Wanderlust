# Wanderlust

A travel-planning app where people can plan trips, share public travel experiences, and learn from other travelers' recommendations.

![Wanderlust system architecture](Architecture.png)

## Features

- Plan trips with dates, budget, notes, and itineraries
- Search public travel posts by place
- Share trip photos and practical advice
- Like posts and save posts or destinations to Favorites
- Manage profiles, invitations, and travel memories

## Project Structure

- `Client/frontend` - React frontend
- `Server` - Node.Js and Express API

## Requirements

- Node.js and npm
- PostgreSQL database
- Cloudinary account for image uploads
- Brevo for SMTP Mailing
- Google Gemini API key for AI trip planning

## Local Setup

Install dependencies:

```sh
cd Server
npm install
cd ../Client/frontend
npm install
```

### Password reset email

Use the SMTP credentials provided by your email service, and keep them in the server's deployment environment or an untracked local `.env` file. Do not commit real credentials. In production, `CLIENT_URL` must use HTTPS; if multiple client origins are configured, the first one is used in reset links.

### AI trip planner

The Profile page can generate destination recommendations and day-by-day trip
plans. The authenticated Express API calls Google Gemini and saves a selected plan as
a regular user trip, so it also appears in **My trips**. The API key must only
be configured in the server environment, never in the React/Vercel client:

- `GEMINI_API_KEY` - required secret for the server
- `GEMINI_MODEL` - optional model ID; defaults to `gemini-3.5-flash-lite`

Set these variables in the backend deployment environment and locally in the
Server `.env` file. AI-generated travel details can be outdated; verify
time-sensitive information before booking.
