// Binary wire format, 24 bytes little-endian: seq u32 | tile u32 | price f64 | balance f64
export function encodePacket({ seq, tile, price, balance }) {
  const buffer = Buffer.alloc(24);
  buffer.writeUInt32LE(seq, 0);
  buffer.writeUInt32LE(tile, 4);
  buffer.writeDoubleLE(price, 8);
  buffer.writeDoubleLE(balance, 16);
  return buffer;
}

export function decodePacket(buffer) {
  return {
    seq: buffer.readUInt32LE(0),
    tile: buffer.readUInt32LE(4),
    price: buffer.readDoubleLE(8),
    balance: buffer.readDoubleLE(16),
  };
}
