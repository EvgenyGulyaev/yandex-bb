import {
  experimental_Icon,
  type ExperimentalIconProps,
} from "@get-bb/plugin-sdk/app";
import { LOCAL_ICONS, LocalIcon } from "../../src/ui/svg-icons";

export type IconName = string;
export type IconProps = ExperimentalIconProps;

const HostIcon = experimental_Icon;

export function Icon({
  name,
  fallback,
  className,
  style,
  ...aria
}: IconProps) {
  if (LOCAL_ICONS[name] !== undefined) {
    return (
      <LocalIcon
        name={name}
        className={className}
        style={style}
        {...aria}
      />
    );
  }

  return (
    <HostIcon
      name={name}
      fallback={fallback}
      className={className}
      style={style}
      {...aria}
    />
  );
}
