import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  TextInput,
  PanResponder,
  Platform,
  ScrollView,
  View,
  type ScrollViewProps,
} from "react-native";
import { horizontalGesture } from "../domain/gestures";

type Props = ScrollViewProps & {
  managesScroll?: boolean;
  scrollRef: React.RefObject<ScrollView | null>;
  revealFields?: boolean;
  width: number;
  rtl: boolean;
  canGoBack: boolean;
  details: boolean;
  blocked: boolean;
  onNavigate: (action: "back" | "next" | "previous") => void;
};

export function GestureScroll({
  scrollRef,
  revealFields = false,
  managesScroll,
  width,
  rtl,
  canGoBack,
  details,
  blocked,
  onNavigate,
  ...props
}: Props) {
  const follow = Platform.OS !== "web" && revealFields;
  const viewport = useRef<View>(null);
  const offset = useRef(0);
  const [inset, setInset] = useState(0);
  const reveal = useCallback(() => {
    if (!follow) return;
    const input = TextInput.State.currentlyFocusedInput();
    const scroll = scrollRef.current;
    const keyboard = Keyboard.metrics();
    if (!input || !scroll || !keyboard) return;
    viewport.current?.measureInWindow((_x, top, _w, height) => {
      if (!height || !Keyboard.isVisible() || scroll !== scrollRef.current)
        return;
      // Edge-to-edge Android may overlay the form instead of resizing its window.
      const bottom = Math.min(top + height, keyboard.screenY);
      setInset(Math.max(0, Math.ceil(top + height - bottom)));
      input.measureInWindow((_left, y, _width, h) => {
        if (
          !h ||
          input !== TextInput.State.currentlyFocusedInput() ||
          !Keyboard.isVisible() ||
          scroll !== scrollRef.current
        )
          return;
        // Leave room for the action below the field when the keyboard opens.
        const overlap = Math.min(y - top, y + h + 84 - bottom);
        if (overlap > 0)
          scroll.scrollTo({ y: offset.current + overlap, animated: true });
      });
    });
  }, [follow, scrollRef]);
  useEffect(() => {
    if (!follow) return;
    const shown = Keyboard.addListener("keyboardDidShow", reveal);
    const hidden = Keyboard.addListener("keyboardDidHide", () => setInset(0));
    return () => {
      shown.remove();
      hidden.remove();
      setInset(0);
    };
  }, [follow, reveal]);
  const singleTouch = useRef(true);
  const origin = useRef({ x: 0, y: 0 });
  const latest = useRef({
    width,
    rtl,
    canGoBack,
    details,
    blocked,
    onNavigate,
  });
  latest.current = { width, rtl, canGoBack, details, blocked, onNavigate };
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: (event, gesture) => {
          if (gesture.numberActiveTouches === 1) {
            origin.current = {
              x: event.nativeEvent.pageX,
              y: event.nativeEvent.pageY,
            };
            singleTouch.current = true;
          } else singleTouch.current = false;
          return false;
        },
        onPanResponderMove: (_event, gesture) => {
          if (gesture.numberActiveTouches !== 1) singleTouch.current = false;
        },
        onPanResponderTerminate: () => {
          singleTouch.current = false;
        },
        onMoveShouldSetPanResponderCapture: (_event, gesture) => {
          const p = latest.current;
          return (
            !p.blocked &&
            singleTouch.current &&
            horizontalGesture(
              gesture.moveX - origin.current.x,
              gesture.moveY - origin.current.y,
              origin.current.x,
              p.width,
              gesture.numberActiveTouches,
              p.rtl,
              Platform.OS === "ios" && p.canGoBack,
              p.details,
            ) !== null
          );
        },
        onPanResponderRelease: (_event, gesture) => {
          const p = latest.current;
          // Touch count is zero on release; multi-touch is rejected when claiming.
          const action = horizontalGesture(
            gesture.moveX - origin.current.x,
            gesture.moveY - origin.current.y,
            origin.current.x,
            p.width,
            1,
            p.rtl,
            Platform.OS === "ios" && p.canGoBack,
            p.details,
          );
          if (!p.blocked && singleTouch.current && action) p.onNavigate(action);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [],
  );
  return (
    <View
      ref={viewport}
      collapsable={!follow}
      style={{ flex: 1 }}
      {...responder.panHandlers}
    >
      {managesScroll ? (
        props.children
      ) : (
        <ScrollView
          {...props}
          ref={scrollRef}
          onFocus={follow ? () => requestAnimationFrame(reveal) : props.onFocus}
          onScroll={
            follow
              ? (e) => {
                  offset.current = e.nativeEvent.contentOffset.y;
                  props.onScroll?.(e);
                }
              : props.onScroll
          }
          scrollEventThrottle={follow ? 16 : props.scrollEventThrottle}
          onContentSizeChange={
            follow
              ? (w, h) => {
                  props.onContentSizeChange?.(w, h);
                  if (inset) reveal();
                }
              : props.onContentSizeChange
          }
          contentContainerStyle={
            follow && inset
              ? [props.contentContainerStyle, { paddingBottom: inset + 32 }]
              : props.contentContainerStyle
          }
          alwaysBounceVertical
          scrollsToTop
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={
            props.keyboardDismissMode ??
            // Web treats focus-driven scrolling as a drag and blurs the field.
            (Platform.OS === "web" && revealFields
              ? "none"
              : Platform.OS === "ios"
                ? "interactive"
                : "on-drag")
          }
        />
      )}
    </View>
  );
}
