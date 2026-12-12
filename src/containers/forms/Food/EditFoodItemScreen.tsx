import React, {FC} from 'react';
import {useRoute} from '@react-navigation/native';
import {Text} from 'react-native';
import {useEditFoodItem} from 'app/hooks/foods/useEditFoodItem';
import {Food_Tracking_TAB_SCREEN} from 'app/constants/SCREEN_NAMES';
import {
  useFoodItemSubmission,
  type FoodItemRouteParams,
} from './useFoodItemSubmission';
import type {FoodItemDTO} from 'app/types/food.types';
import FoodItemForm from 'app/components/forms/FoodItemForm/FoodItemForm';
import styled from 'styled-components/native';
import type {ThemeType} from 'app/types/theme';
import Loader from 'app/components/common-ui/Loader/Loader';

const EditFoodItemScreen: FC = () => {
  const route = useRoute();
  const {setFsFoodItems, foodItem} = route.params as FoodItemRouteParams & {
    foodItem: FoodItemDTO;
  };
  const {editFoodItem} = useEditFoodItem();
  const {isLoading, error, onSubmit, submitHandlerRef} = useFoodItemSubmission(
    editFoodItem,
    setFsFoodItems,
    Food_Tracking_TAB_SCREEN,
  );

  return (
    <EditFoodItemScreenContainer>
      {error && <Text>{error}</Text>}
      <FoodItemForm
        onSubmit={onSubmit}
        foodItem={foodItem}
        submitHandlerRef={submitHandlerRef}
      />
      {isLoading && <Loader />}
      <EditFoodItemScreenButton
        onPress={() => (isLoading ? null : submitHandlerRef.current?.())}>
        <EditFoodItemScreenButtonText>
          {isLoading ? 'Loading...' : 'Edit'}
        </EditFoodItemScreenButtonText>
      </EditFoodItemScreenButton>
    </EditFoodItemScreenContainer>
  );
};

/// Use theme from here - src/style/theme.ts

const EditFoodItemScreenContainer = styled.View<{theme: ThemeType}>`
  flex: 1;
  background-color: ${({theme}) => theme.backgroundColor};
  padding: 20px;
`;

const EditFoodItemScreenButton = styled.TouchableOpacity<{theme: ThemeType}>`
  background-color: ${({theme}) => theme.buttonBackgroundColor};
  padding: 10px;
  border-radius: 5px;
  margin-top: 20px;
`;

const EditFoodItemScreenButtonText = styled.Text<{theme: ThemeType}>`
  color: ${({theme}) => theme.buttonTextColor};
  text-align: center;
`;

export default EditFoodItemScreen;
