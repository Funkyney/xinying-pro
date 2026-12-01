const assert = require("node:assert/strict");
const sharp = require("sharp");
const MODEL = "gpt-6.1-sol";
function completion(text, tool) {
  const id = Math.random().toString(36).slice(2);
  const item = tool ? { id: `fc_${id}`, type: "function_call", namespace: "mcp__xinying_pro", name: "diagnostic_echo", call_id: `call_${id}`, arguments: JSON.stringify(tool), status: "completed" }
    : { id: `msg_${id}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  const events = [
    { type: "response.created", response: { id: `resp_${id}`, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, ...(!tool ? { status: "in_progress", content: [] } : {}) } },
    ...(!tool ? [{ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text }] : []),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: `resp_${id}`, object: "response", status: "completed", model: MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}
module.exports = function createDiagnosticProvider() {
  let mode = "success", calls = 0, total = 0, marker = "", definitions;
  return {
    mode(value) { mode = value; calls = 0; },
    stats: () => ({ mode, calls, total, definitions }),
    request: async (url, init) => {
      assert.equal(url, "https://fixture.invalid/v1/responses"); assert.equal(init.redirect, "manual");
      const body = JSON.parse(String(init.body)); assert.equal(body.model, MODEL); assert.equal(body.max_output_tokens, 2048);
      const input = JSON.stringify(body.input); assert.ok(!input.includes("PRIVATE_USER_MATERIAL_DO_NOT_SEND"));
      calls++; total++;
      if (mode === "stop") return new Promise((_resolve, reject) => { init.signal.addEventListener("abort", () => reject(Error("fixture stopped")), { once: true }); });
      if (calls === 1) {
        definitions = body.input.filter(item => item.type === "additional_tools").flatMap(item => item.tools).flatMap(item => item.tools).map(item => item.name);
        assert.deepEqual(definitions, ["diagnostic_echo"]);
        marker = input.match(/记住标记 ([a-f0-9]{20})/)[1]; return completion(marker);
      }
      if (calls === 2) { assert.ok(input.includes(marker)); return completion(marker); }
      if (calls === 3) {
        const image = body.input.flatMap(item => item.content || []).find(item => item.type === "input_image");
        assert.ok(image.image_url.startsWith("data:image/png;base64,"));
        const { data, info } = await sharp(Buffer.from(image.image_url.split(",")[1], "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true }); assert.equal(info.width, 256);
        const color = offset => { const [r, g, b] = data.subarray(offset, offset + 3); return b > 200 ? "BLUE" : r > 200 && g > 200 ? "YELLOW" : r > 200 ? "RED" : "GREEN"; };
        return completion(mode === "image-fail" ? "WRONG" : `${color(0)}|${color(255 * 3)}`);
      }
      if (calls === 4) return completion("", { challenge: input.match(/challenge为([a-f0-9]{20})/)[1] });
      assert.equal(calls, 5);
      const outputs = body.input.filter(item => item.type === "function_call_output").flatMap(item => item.output);
      const receipt = outputs.map(item => { try { return JSON.parse(item.text); } catch { return null; } }).find(item => item && item.receipt);
      assert.match(receipt.receipt, /^[a-f0-9]{24}$/); return completion(receipt.receipt);
    },
  };
};
