import { OmitType, PartialType } from '@nestjs/swagger';

import { CreateObservationDto } from './create-observation.dto';

// The group of an observation cannot be changed after the fact — a report filed
// against the wrong group is corrected by filing a new one.
export class UpdateObservationDto extends PartialType(
  OmitType(CreateObservationDto, ['groupId'] as const),
) {}
