"""Builds the unsigned 'Agon Alarms' Shortcut.

Input (from Agōn): one line per alarm  ->  HH:MM|Agōn: Time for leg day|Monday,Wednesday
1. Find all Clock alarms; delete every one whose label contains "Agōn" (last week's set).
2. For each line: Add Alarm at HH:MM, named after the label, repeating on those weekdays.
Formats follow the iOS 26.5 editor export (App Intents entity properties, repeat bindings).
"""
import plistlib, uuid

U = lambda: str(uuid.uuid4()).upper()
OBJ = '\ufffc'


def ref(uid, name, prop=None):
    v = {'OutputUUID': uid, 'Type': 'ActionOutput', 'OutputName': name}
    if prop:
        v['Aggrandizements'] = [{'Type': 'WFPropertyVariableAggrandizement', 'PropertyName': prop,
                                 'PropertyUserInfo': {'WFLinkEntityContentPropertyUserInfoPropertyIdentifier': prop}}]
    return v


def att(v):  # a whole variable
    return {'Value': v, 'WFSerializationType': 'WFTextTokenAttachment'}


def tok(v):  # a variable inside text
    return {'Value': {'attachmentsByRange': {'{0, 1}': v}, 'string': OBJ}, 'WFSerializationType': 'WFTextTokenString'}


def act(ident, **p):
    return {'WFWorkflowActionIdentifier': ident, 'WFWorkflowActionParameters': p}


A = []
# --- 1. remove last week's Agōn alarms -------------------------------------------------
find, loop1, g1, if1 = U(), U(), U(), U()
A.append(act('com.apple.mobiletimer-framework.MobileTimerIntents.MTGetAlarmsIntent', UUID=find))
A.append(act('is.workflow.actions.repeat.each', UUID=loop1, GroupingIdentifier=g1, WFControlFlowMode=0,
             WFInput=att(ref(find, 'Alarms'))))
A.append(act('is.workflow.actions.conditional', GroupingIdentifier=if1, WFControlFlowMode=0, WFCondition=99,
             WFConditionalActionString='Agōn',
             WFInput={'Type': 'Variable', 'Variable': att(ref(loop1, 'Repeat Item', 'label'))}))
A.append(act('com.apple.clock.DeleteAlarmIntent', UUID=U(), entities=att(ref(loop1, 'Repeat Item'))))
A.append(act('is.workflow.actions.conditional', GroupingIdentifier=if1, WFControlFlowMode=2, UUID=U()))
A.append(act('is.workflow.actions.repeat.each', GroupingIdentifier=g1, WFControlFlowMode=2, UUID=U()))

# --- 2. add this week's alarms -----------------------------------------------------------
lines, loop2, g2 = U(), U(), U()
A.append(act('is.workflow.actions.text.split', UUID=lines, WFTextSeparator='New Lines', text=tok({'Type': 'ExtensionInput'})))
A.append(act('is.workflow.actions.repeat.each', UUID=loop2, GroupingIdentifier=g2, WFControlFlowMode=0,
             WFInput=att(ref(lines, 'Split Text'))))
parts = U()
A.append(act('is.workflow.actions.text.split', UUID=parts, WFTextSeparator='Custom', WFTextCustomSeparator='|',
             text=tok(ref(loop2, 'Repeat Item'))))
t, n, d = U(), U(), U()
A.append(act('is.workflow.actions.getitemfromlist', UUID=t, WFItemSpecifier='First Item', WFInput=att(ref(parts, 'Split Text'))))
A.append(act('is.workflow.actions.getitemfromlist', UUID=n, WFItemSpecifier='Item At Index', WFItemIndex=2, WFInput=att(ref(parts, 'Split Text'))))
A.append(act('is.workflow.actions.getitemfromlist', UUID=d, WFItemSpecifier='Last Item', WFInput=att(ref(parts, 'Split Text'))))
days = U()
A.append(act('is.workflow.actions.text.split', UUID=days, WFTextSeparator='Custom', WFTextCustomSeparator=',',
             text=tok(ref(d, 'Item from List'))))
A.append(act('com.apple.mobiletimer-framework.MobileTimerIntents.MTCreateAlarmIntent', UUID=U(),
             dateComponents=tok(ref(t, 'Item from List')), name=tok(ref(n, 'Item from List')),
             repeats=att(ref(days, 'Split Text')), allowsSnooze=True, OpenWhenRun=False, ShowWhenRun=False))
A.append(act('is.workflow.actions.repeat.each', GroupingIdentifier=g2, WFControlFlowMode=2, UUID=U()))

wf = {
    'WFWorkflowClientVersion': '3218.0.4', 'WFWorkflowMinimumClientVersion': 900, 'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconStartColor': 4271458815, 'WFWorkflowIconGlyphNumber': 59511},
    'WFWorkflowImportQuestions': [], 'WFWorkflowTypes': [], 'WFQuickActionSurfaces': [],
    'WFWorkflowInputContentItemClasses': ['WFStringContentItem'], 'WFWorkflowHasShortcutInputVariables': True,
    'WFWorkflowOutputContentItemClasses': [], 'WFWorkflowHasOutputFallback': False,
    'WFWorkflowActions': A,
}
with open('Agon Alarms.unsigned.shortcut', 'wb') as f:
    plistlib.dump(wf, f, fmt=plistlib.FMT_BINARY)
print('ok', len(A), 'actions')
