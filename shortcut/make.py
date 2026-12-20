"""Builds the unsigned 'Agon Alarms' Shortcut: text lines 'HH:MM|Label' -> one Clock alarm each."""
import plistlib, uuid
U = lambda: str(uuid.uuid4()).upper()
u1, u2, u3, u4, u5, g = U(), U(), U(), U(), U(), U()
def out(uid, name): return {'Value': {'OutputUUID': uid, 'Type': 'ActionOutput', 'OutputName': name}, 'WFSerializationType': 'WFTextTokenAttachment'}
def tok(att): return {'Value': {'attachmentsByRange': {'{0, 1}': att}, 'string': '\ufffc'}, 'WFSerializationType': 'WFTextTokenString'}
actions = [
  {'WFWorkflowActionIdentifier': 'is.workflow.actions.text.split', 'WFWorkflowActionParameters': {
      'UUID': u1, 'WFTextSeparator': 'New Lines', 'text': tok({'Type': 'ExtensionInput'})}},
  {'WFWorkflowActionIdentifier': 'is.workflow.actions.repeat.each', 'WFWorkflowActionParameters': {
      'GroupingIdentifier': g, 'WFControlFlowMode': 0, 'WFInput': out(u1, 'Split Text')}},
  {'WFWorkflowActionIdentifier': 'is.workflow.actions.text.split', 'WFWorkflowActionParameters': {
      'UUID': u2, 'WFTextSeparator': 'Custom', 'WFTextCustomSeparator': '|', 'text': tok({'Type': 'Variable', 'VariableName': 'Repeat Item'})}},
  {'WFWorkflowActionIdentifier': 'is.workflow.actions.getitemfromlist', 'WFWorkflowActionParameters': {
      'UUID': u3, 'WFItemSpecifier': 'First Item', 'WFInput': out(u2, 'Split Text')}},
  {'WFWorkflowActionIdentifier': 'is.workflow.actions.getitemfromlist', 'WFWorkflowActionParameters': {
      'UUID': u4, 'WFItemSpecifier': 'Last Item', 'WFInput': out(u2, 'Split Text')}},
  {'WFWorkflowActionIdentifier': 'com.apple.mobiletimer-framework.MobileTimerIntents.MTCreateAlarmIntent', 'WFWorkflowActionParameters': {
      'UUID': u5, 'ShowWhenRun': False,
      'dateComponents': tok({'OutputUUID': u3, 'Type': 'ActionOutput', 'OutputName': 'Item from List'}),
      'label': tok({'OutputUUID': u4, 'Type': 'ActionOutput', 'OutputName': 'Item from List'})}},
  {'WFWorkflowActionIdentifier': 'is.workflow.actions.repeat.each', 'WFWorkflowActionParameters': {
      'GroupingIdentifier': g, 'WFControlFlowMode': 2, 'UUID': U()}},
]
wf = {
  'WFWorkflowClientVersion': '2607.0.2', 'WFWorkflowMinimumClientVersion': 900, 'WFWorkflowMinimumClientVersionString': '900',
  'WFWorkflowIcon': {'WFWorkflowIconStartColor': 4271458815, 'WFWorkflowIconGlyphNumber': 59511},
  'WFWorkflowImportQuestions': [], 'WFWorkflowTypes': [], 'WFQuickActionSurfaces': [],
  'WFWorkflowInputContentItemClasses': ['WFStringContentItem'], 'WFWorkflowHasShortcutInputVariables': True,
  'WFWorkflowOutputContentItemClasses': [], 'WFWorkflowHasOutputFallback': False,
  'WFWorkflowActions': actions,
}
with open('Agon Alarms.unsigned.shortcut', 'wb') as f: plistlib.dump(wf, f, fmt=plistlib.FMT_BINARY)
print('ok')
