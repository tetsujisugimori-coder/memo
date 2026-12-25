"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const source = fs.readFileSync("app.js", "utf8");
function fixture() {
  let time = 10000;
  const ctx = vm.createContext({
    currentId:"A", editorCompositionNoteId:null, titleCompositionNoteId:null,
    compositionUndoSnapshot:null, completedComposition:null, noteCompositionWaiters:new Map(),
    undoStack:[], redoStack:[], UNDO_LIMIT:100, lastUndoSnapshotAt:0, UNDO_INPUT_INTERVAL_MS:1000,
    titleInput:{value:"題", events:{}, addEventListener(name, cb){this.events[name]=cb;}},
    editor:{value:"確定", events:{}, addEventListener(name, cb){this.events[name]=cb;}},
    undoBtn:{}, redoBtn:{}, saved:[],
    Date:{now:()=>time}, queueMicrotask, console,
    typingPerformanceEnabled:false,
    editorCaretCompositionActive:false, stopEditorCaretAnimation(){}, resetEditorCaretIdle(){},
    normalizeEditorFigureIds(){}, renderTableBlockEditors(){}, renderNoteMeta(){}, renderSaveStatus(){},
    scheduleSave(){ctx.saved.push([ctx.titleInput.value,ctx.editor.value]);},
    flushPendingMemoLinkRenameSyncs:async()=>{},
  });
  for (const name of ["isNoteEditorComposing","rememberCompositionUndoSnapshot","finishNoteEditorComposition",
    "captureUndoSnapshot","isExplicitCompositionCompletionInput","shouldForceUndoSnapshot","pushUndoSnapshot","undoLastEdit","redoLastEdit","updateUndoButton"]) {
    const match = source.match(new RegExp("function " + name + "\\([^]*?\\n\\}"));
    // The original main does not define the new helper functions. Execute
    // its real event handlers/undo routines as the negative control.
    if (match) vm.runInContext(match[0],ctx);
  }
  for (const element of ["editor","titleInput"]) for (const event of ["compositionstart","compositionend"]) {
    const match=source.match(new RegExp(element+'\\.addEventListener\\("'+event+'", \\(\\) => \\{[^]*?\\n\\}\\);'));
    assert.ok(match, element+" "+event);
    vm.runInContext(match[0],ctx);
  }
  return {ctx, tick(){time+=1500}, async finish(element){element.events.compositionend(); await Promise.resolve();}};
}

test("P2: 長いIME変換を取り消した後のアプリUndoに未確定値が残らない", async()=>{
  const f=fixture(),{ctx:c}=f;
  c.captureUndoSnapshot({inputType:"insertText"});
  c.editor.value="確定済み追加";
  c.editor.events.compositionstart();
  f.tick();
  c.captureUndoSnapshot({inputType:"insertCompositionText",isComposing:true});
  c.editor.value="いちじ";
  f.tick();
  c.captureUndoSnapshot({inputType:"insertCompositionText",isComposing:true});
  c.editor.value="一次";
  f.tick();
  c.captureUndoSnapshot({inputType:"insertCompositionText",isComposing:true});
  c.editor.value="確定済み追加";
  await f.finish(c.editor);
  c.undoLastEdit();
  assert.equal(c.editor.value,"確定");
  assert.deepEqual(c.saved.at(-1),["題","確定"]);
  c.redoLastEdit();
  assert.equal(c.editor.value,"確定済み追加");
});
test("IME確定は開始前の値を1履歴として保持しUndo/Redoできる", async()=>{
  const f=fixture(),{ctx:c}=f;
  c.titleInput.events.compositionstart();
  c.captureUndoSnapshot({inputType:"insertCompositionText",isComposing:true});
  c.titleInput.value="へんかん";
  f.tick();
  c.captureUndoSnapshot({inputType:"insertCompositionText",isComposing:true});
  c.titleInput.value="変換";
  await f.finish(c.titleInput);
  assert.equal(c.undoStack.length,1);
  c.undoLastEdit();
  assert.equal(c.titleInput.value,"題");
  c.redoLastEdit();
  assert.equal(c.titleInput.value,"変換");
});
test("純粋取消は既存Redoを失わず、IME中のアプリUndo/Redoを拒否する",async()=>{
  const f=fixture(),{ctx:c}=f;
  c.captureUndoSnapshot({inputType:"insertText"});
  c.editor.value="次";
  c.undoLastEdit();
  c.editor.events.compositionstart();
  c.captureUndoSnapshot({inputType:"insertCompositionText",isComposing:true});
  c.editor.value="仮";
  c.undoLastEdit();
  c.redoLastEdit();
  assert.equal(c.editor.value,"仮");
  c.editor.value="確定";
  await f.finish(c.editor);
  c.redoLastEdit();
  assert.equal(c.editor.value,"次");
});
