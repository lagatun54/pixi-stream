// PixiBundle supplies the exact output length and limits it to one block.
export function decodeLz4Block(input: Uint8Array, size: number) {
  const output = new Uint8Array(size);
  let read = 0;
  let written = 0;
  const invalid = () => new Error('Invalid LZ4 bundle block');

  function length(initial: number) {
    if (initial !== 15) return initial;
    let total = initial;
    let next;
    do {
      if (read >= input.length) throw invalid();
      next = input[read++];
      total += next;
    } while (next === 255);
    return total;
  }

  while (read < input.length) {
    const token = input[read++];
    const literals = length(token >>> 4);
    if (read + literals > input.length || written + literals > size) throw invalid();
    output.set(input.subarray(read, read + literals), written);
    read += literals;
    written += literals;
    if (read === input.length) {
      if (written === size && literals >= Math.min(size, 5)) return output;
      throw invalid();
    }

    if (read + 2 > input.length || written > size - 12) throw invalid();
    const distance = input[read] | (input[read + 1] << 8);
    read += 2;
    const match = length(token & 15) + 4;
    const end = written + match;
    if (!distance || distance > written || end > size - 5) throw invalid();

    if (match < 64) {
      for (; written < end; written++) output[written] = output[written - distance];
    } else {
      // Copy the available pattern, then double the available bytes per copy.
      const start = written - distance;
      while (written < end) {
        const count = Math.min(written - start, end - written);
        output.copyWithin(written, start, start + count);
        written += count;
      }
    }
  }
  throw invalid();
}
