import { io } from 'socket.io-client'

const socket = io('http://localhost:3000')

socket.on('connect', () => {
  for (let i = 1; i <= 7; i++) {
    socket.emit('visitor:message', `test ${i}`)
  }
})

socket.on('chat:error', (text) => console.log('error:', text))