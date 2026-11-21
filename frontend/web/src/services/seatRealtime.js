import { io } from "socket.io-client";

export const seatSocket = io(import.meta.env.VITE_API_BASE_URL || "http://localhost:4001", {
  autoConnect: true,
});
