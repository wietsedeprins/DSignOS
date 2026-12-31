import { type Feature, featureSchema } from '@dsignos/contracts';
import { FEATURE_LABELS } from '../lib/labels';

const NAME = 'features';

export const featuresFrom = (data: FormData): Feature[] =>
  featureSchema.array().parse(data.getAll(NAME));

interface Props {
  legend: string;
  chosen: Feature[];
  /** What is in the plan already, so there is nothing to choose. */
  included?: Feature[];
}

export function FeatureChecks({ legend, chosen, included = [] }: Props) {
  return (
    <fieldset>
      <legend>{legend}</legend>
      {featureSchema.options
        .filter((feature) => !included.includes(feature))
        .map((feature) => (
          <label key={feature} className="check">
            <input
              type="checkbox"
              name={NAME}
              value={feature}
              defaultChecked={chosen.includes(feature)}
            />
            {FEATURE_LABELS[feature]}
          </label>
        ))}
    </fieldset>
  );
}
