import express from 'express'
import { createServer } from 'http'
import { Server } from 'socket.io'
import TelegramBot from 'node-telegram-bot-api'

const app = express()
const server = createServer(app)

const io = new Server(server, {
  cors: {
    origin: [
      'https://ringletdev.ca',
      'https://www.ringletdev.ca',
      'https://curlycoder.ca', // old domain, remove once it redirects
      'http://localhost:5173',
    ],
  },
  maxHttpBufferSize: 1e4, // 10 KB: oversized packets are dropped
})

const OWNER_ID = Number(process.env.OWNER_ID)
const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true })

bot.on('polling_error', (err) => console.error('polling error:', err.message))

// ---------- Protection settings ----------
const WINDOW_MS = 10_000 // rate limit window
const MAX_PER_WINDOW = 5 // messages allowed per window
const MAX_PER_SOCKET = 50 // total messages per connection
const MAX_CONN_PER_IP = 5 // simultaneous connections per IP

// ---------- State ----------
const sessions = new Map() // Telegram message id -> socket.id
const socketMessages = new Map() // socket.id -> Set of Telegram message ids
const connectionsPerIp = new Map() // ip -> number of connections
let lastSocketId = null // last visitor who wrote (for replies without Reply)

// ---------- Helpers ----------
function createLimiter() {
  let hits = []
  return () => {
    const now = Date.now()
    hits = hits.filter((t) => now - t < WINDOW_MS)
    if (hits.length >= MAX_PER_WINDOW) return false
    hits.push(now)
    return true
  }
}

function getIp(socket) {
  // Behind a proxy (Render, etc.) the real IP is in this header
  const forwarded = socket.handshake.headers['x-forwarded-for']
  return forwarded ? forwarded.split(',')[0].trim() : socket.handshake.address
}

app.get('/health', (req, res) => res.send('ok'))

// ---------- VISITOR -> OWNER ----------
io.on('connection', (socket) => {
  const ip = getIp(socket)
  const count = (connectionsPerIp.get(ip) || 0) + 1

  if (count > MAX_CONN_PER_IP) {
    socket.emit('chat:error', 'Too many connections.')
    socket.disconnect(true)
    return
  }
  connectionsPerIp.set(ip, count)

  console.log('visitor connected:', socket.id)

  const allow = createLimiter()
  let total = 0

  socket.on('visitor:message', async (text) => {
    if (typeof text !== 'string') return

    const clean = text.trim().slice(0, 500)
    if (!clean) return

    if (!allow()) {
      socket.emit('chat:error', 'Too many messages. Please wait a moment.')
      return
    }

    total += 1
    if (total > MAX_PER_SOCKET) {
      socket.emit('chat:error', 'Message limit reached.')
      socket.disconnect(true)
      return
    }

    try {
      const sent = await bot.sendMessage(OWNER_ID, `💬 ${clean}`)
      sessions.set(sent.message_id, socket.id)

      if (!socketMessages.has(socket.id)) {
        socketMessages.set(socket.id, new Set())
      }
      socketMessages.get(socket.id).add(sent.message_id)

      lastSocketId = socket.id
    } catch (err) {
      console.error('telegram error:', err.message)
      socket.emit('chat:error', 'Message could not be sent. Please try again.')
    }
  })

  socket.on('disconnect', () => {
    console.log('visitor left:', socket.id)

    // Decrease the connection counter for this IP
    const left = (connectionsPerIp.get(ip) || 1) - 1
    if (left <= 0) connectionsPerIp.delete(ip)
    else connectionsPerIp.set(ip, left)

    // Clean up the session lookup
    for (const id of socketMessages.get(socket.id) || []) {
      sessions.delete(id)
    }
    socketMessages.delete(socket.id)

    if (lastSocketId === socket.id) lastSocketId = null
  })
})

// ---------- OWNER -> VISITOR ----------
bot.on('message', (msg) => {
  if (msg.chat.id !== OWNER_ID) return
  if (!msg.text) return

  // Reply targets a specific visitor; a plain message goes to the last one
  const replyTo = msg.reply_to_message?.message_id
  const socketId = replyTo ? sessions.get(replyTo) : lastSocketId

  if (!socketId) {
    bot.sendMessage(OWNER_ID, 'No active visitor.')
    return
  }

  io.to(socketId).emit('owner:message', msg.text.slice(0, 1000))
})

const PORT = process.env.PORT || 3000
server.listen(PORT, () => console.log(`Server on :${PORT}`))